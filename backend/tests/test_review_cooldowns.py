"""Integration tests against an isolated, disposable database.

RUN_REVIEW_DB_TESTS=1 opts in using MONGO_URL from backend/.env. Application
DB_NAME is never used. Only a freshly generated rct_* DB is dropped.
"""
import os
import sys
import unittest
from pathlib import Path
from uuid import uuid4
from datetime import timedelta
from unittest.mock import patch

from dotenv import load_dotenv
load_dotenv(Path(__file__).resolve().parents[1] / '.env')
os.environ.setdefault('MONGO_URL', 'mongodb://localhost:27017')
os.environ.setdefault('DB_NAME', 'unused_review_test_default')
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bson import ObjectId
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from motor.motor_asyncio import AsyncIOMotorClient
import core
import routes_public as public
import review_cooldowns as cooldowns
import routes_cooldowns as admin
import routes_store


@unittest.skipUnless(os.environ.get('RUN_REVIEW_DB_TESTS') == '1', 'Set RUN_REVIEW_DB_TESTS=1 for isolated MongoDB tests')
class ReviewCooldownTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.name = 'rct_' + uuid4().hex
        self.client = AsyncIOMotorClient(os.environ['MONGO_URL'], serverSelectionTimeoutMS=5000)
        self.db = self.client[self.name]
        self.patches = [patch.object(module, 'db', self.db) for module in (core, public, cooldowns, admin, routes_store)]
        self.patches.append(patch.object(cooldowns, 'client', self.client))
        for p in self.patches:
            p.start()
        await cooldowns.migrate_cooldowns()
        self.stores = [{'_id': ObjectId(), 'name': f'Store {n}', 'slug': f'store-{n}', 'status': 'active',
                        'industry': 'salon', 'features': {'reviews': True}, 'enabled_languages': ['en','hi','gu']} for n in range(3)]
        await self.db.stores.insert_many(self.stores)
        self.sa = {'_id': ObjectId(), 'role': 'super_admin', 'email': 'test-admin@example.test', 'name': 'Test Admin'}
        self.owner = {'_id': ObjectId(), 'role': 'store_admin', 'email': 'test-owner@example.test'}
        await self.db.users.insert_many([self.sa, self.owner])
        await self.db.store_memberships.insert_one({'user_id': self.owner['_id'], 'store_id': self.stores[0]['_id']})
        self.app = FastAPI()
        self.app.include_router(public.router)
        self.app.include_router(admin.router)
        self.app.include_router(routes_store.router)
        self.http = AsyncClient(transport=ASGITransport(app=self.app), base_url='http://test')
        self.t = await self.template(['haircut'])

    async def asyncTearDown(self):
        await self.http.aclose()
        # Exact fresh DB identity only; never use configured DB_NAME for cleanup.
        assert self.name.startswith('rct_') and len(self.name) == len('rct_') + 32
        await self.client.drop_database(self.name)
        self.client.close()
        for p in reversed(self.patches):
            p.stop()

    async def template(self, tags, **kwargs):
        doc = {'_id': ObjectId(), 'text': 'Example review ' + uuid4().hex, 'rating': 5, 'language': 'en',
               'tags': tags, 'active': True, 'is_global': True, 'industry': 'salon', 'store_ids': [], **kwargs}
        doc['hash'] = core.text_hash(doc['text'])
        await self.db.review_templates.insert_one(doc)
        return doc

    def auth(self, user=None):
        return {'Authorization': 'Bearer ' + core.make_token(str((user or self.sa)['_id']), 'access')}

    async def suggest(self, store=0, **kwargs):
        r = await self.http.post(f"/api/public/stores/{self.stores[store]['slug']}/suggestions",
                                 json={'rating': 5, 'language': 'en', 'session_id': 'review-test-session', 'topics': ['haircut'], **kwargs})
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()

    async def operation(self, body):
        r = await self.http.post('/api/super/cooldowns/operations/preview', json=body, headers=self.auth())
        self.assertEqual(r.status_code, 200, r.text)
        preview = r.json()
        r = await self.http.post(f"/api/super/cooldowns/operations/{preview['operation_id']}/confirm", json={'confirmed': True}, headers=self.auth())
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()['affected'], preview['affected'])
        return r.json()

    async def apply(self, stores=None, templates=None):
        return await self.operation({'action': 'apply', 'scope': 'bulk', 'store_ids': [str(self.stores[s]['_id']) for s in (stores or [0])],
                                     'template_ids': [str(t['_id']) for t in (templates or [self.t])]})

    async def test_strict_topic_combinations_normalization_and_untagged(self):
        staff = await self.template(['staff'])
        both = await self.template(['haircut','staff'])
        styling = await self.template(['styling'])
        normalized = await self.template([' HairCut '])
        await self.template(['haircut','cleanliness'])
        await self.template(['staff','waiting_time'])
        await self.template([])
        for topics, expected in [(['haircut'], {self.t['_id'], normalized['_id']}), (['staff'], {staff['_id']}),
                                 (['haircut','staff'], {self.t['_id'], normalized['_id'], staff['_id'], both['_id']}),
                                 (['haircut','staff','styling'], {self.t['_id'], normalized['_id'], staff['_id'], both['_id'], styling['_id']})]:
            data = await self.suggest(topics=topics)
            self.assertEqual(data['remaining'], len(expected))
            self.assertLessEqual(len(data['items']), 3)
            self.assertTrue({ObjectId(t['id']) for t in data['items']} <= expected)
        self.assertEqual((await self.suggest(topics=[' HAIRCUT ']))['remaining'], 2)

    async def test_rating_language_scope_and_empty(self):
        await self.template(['haircut'], rating=4)
        await self.template(['haircut'], language='hi')
        await self.template(['haircut'], industry='cafe')
        await self.template(['haircut'], is_global=False, store_ids=[self.stores[1]['_id']])
        data = await self.suggest()
        self.assertEqual([i['id'] for i in data['items']], [str(self.t['_id'])])
        self.assertEqual((await self.suggest(language='hi'))['remaining'], 1)
        self.assertEqual((await self.suggest(rating=4))['remaining'], 1)
        self.assertEqual((await self.suggest(topics=['missing']))['items'], [])

    async def test_regenerate_never_drops_topics(self):
        await self.template(['staff'])
        data = await self.suggest(exclude_ids=[str(self.t['_id'])], regenerate=True)
        self.assertTrue(data['cycled'])
        self.assertEqual([i['id'] for i in data['items']], [str(self.t['_id'])])
        data = await self.suggest(topics=['missing'], exclude_ids=[str(self.t['_id'])])
        self.assertEqual(data['items'], [])

    async def test_copy_isolation_repeated_copy_and_expiry(self):
        url = '/api/public/stores/store-0/copy'
        body = {'template_id': str(self.t['_id']), 'session_id': 'review-test-session'}
        self.assertEqual((await self.http.post(url, json=body)).status_code, 200)
        self.assertEqual((await self.http.post(url, json=body)).status_code, 409)
        self.assertEqual((await self.suggest())['items'], [])
        self.assertEqual((await self.suggest(store=1))['remaining'], 1)
        self.assertEqual((await self.suggest(store=2))['remaining'], 1)
        self.assertEqual(await self.db.review_usage_events.count_documents({}), 1)
        await self.db.review_cooldowns.update_many({}, {'$set': {'cooldown_expires_at': core.now()-timedelta(seconds=1)}})
        self.assertEqual((await self.suggest())['remaining'], 1)

    async def test_single_remove_and_audit(self):
        await self.apply([0,1])
        await self.operation({'action': 'remove', 'scope': 'single', 'record_ids': [cooldowns.cooldown_key(self.stores[0]['_id'], self.t['_id'])]})
        self.assertEqual((await self.suggest())['remaining'], 1)
        self.assertEqual((await self.suggest(store=1))['items'], [])
        logs = (await self.http.get('/api/super/cooldowns/audit', headers=self.auth())).json()
        self.assertEqual(logs['total'], 3)
        self.assertEqual(logs['items'][0]['previous_status'], 'active')
        self.assertEqual(logs['items'][0]['new_status'], 'cleared')
        self.assertEqual(logs['items'][0]['admin_name'], 'Test Admin')

    async def test_bulk_remove_only_selected_pairs(self):
        other = await self.template(['haircut'])
        await self.apply([0,1,2], [self.t, other])
        ids = [cooldowns.cooldown_key(self.stores[0]['_id'], t['_id']) for t in [self.t,other]]
        ids.append(cooldowns.cooldown_key(self.stores[1]['_id'], self.t['_id']))
        result = await self.operation({'action': 'remove', 'record_ids': ids})
        self.assertEqual(result['affected'], 3)
        self.assertEqual(await self.db.review_cooldowns.count_documents({'cooldown_status':'active'}), 3)
        self.assertEqual((await self.suggest(store=2))['items'], [])

    async def test_store_wide_and_global_clear_preserve_history(self):
        await self.apply([0,1,2])
        await self.operation({'action': 'remove', 'scope':'store-wide', 'store_ids':[str(self.stores[1]['_id'])]})
        self.assertEqual((await self.suggest(store=1))['remaining'], 1)
        self.assertEqual((await self.suggest())['items'], [])
        await self.operation({'action':'remove', 'scope':'global'})
        self.assertEqual(await self.db.review_cooldowns.count_documents({'cooldown_status':'active'}), 0)
        self.assertEqual(await self.db.review_templates.count_documents({}), 1)
        self.assertEqual(await self.db.stores.count_documents({}), 3)
        self.assertEqual(await self.db.cooldown_audit_logs.count_documents({}), 6)

    async def test_confirm_requires_explicit_confirmation_and_cannot_replay(self):
        r = await self.http.post('/api/super/cooldowns/operations/preview', headers=self.auth(), json={'action':'apply','store_ids':[str(self.stores[0]['_id'])], 'template_ids':[str(self.t['_id'])]})
        url = f"/api/super/cooldowns/operations/{r.json()['operation_id']}/confirm"
        self.assertEqual((await self.http.post(url, headers=self.auth(), json={'confirmed':False})).status_code, 422)
        self.assertEqual((await self.http.post(url, headers=self.auth(), json={'confirmed':True})).status_code, 200)
        self.assertEqual((await self.http.post(url, headers=self.auth(), json={'confirmed':True})).status_code, 409)

    async def test_security_every_admin_endpoint(self):
        for headers, expected in [({},401), (self.auth(self.owner),403)]:
            for url in ['/api/super/cooldowns','/api/super/cooldowns/audit', f"/api/super/cooldowns/stores/{self.stores[1]['_id']}/templates"]:
                self.assertEqual((await self.http.get(url, headers=headers)).status_code, expected)
            for url in ['/api/super/cooldowns/operations/preview',f'/api/super/cooldowns/operations/{ObjectId()}/confirm']:
                self.assertEqual((await self.http.post(url, headers=headers, json={'action':'remove','scope':'global','confirmed':True})).status_code, expected)

    async def test_validation_invalid_and_unassigned_ids(self):
        assigned = await self.template(['haircut'], is_global=False, store_ids=[self.stores[0]['_id']])
        for body in [{'action':'apply','store_ids':[str(ObjectId())],'template_ids':[str(self.t['_id'])]},
                     {'action':'apply','store_ids':[str(self.stores[0]['_id'])],'template_ids':[str(ObjectId())]},
                     {'action':'apply','store_ids':[str(self.stores[1]['_id'])],'template_ids':[str(assigned['_id'])]},
                     {'action':'remove'}, {'action':'remove','record_ids':['unrecognized']}]:
            r=await self.http.post('/api/super/cooldowns/operations/preview', headers=self.auth(), json=body)
            self.assertEqual(r.status_code,422,r.text)
        self.assertEqual(await self.db.review_cooldowns.count_documents({}),0)

    async def test_preview_uses_real_scope_and_filters(self):
        await self.template(['staff'])
        await self.template(['haircut'], industry='cafe')
        body={'rating':5, 'language':'en','session_id':'preview-session','industry':'salon','store_id':str(self.stores[0]['_id']),'topics':['haircut']}
        r=await self.http.post('/api/public/review-preview',headers=self.auth(),json=body)
        self.assertEqual(r.status_code,200,r.text)
        self.assertEqual([i['id'] for i in r.json()['items']],[str(self.t['_id'])])
        await self.apply([0])
        r=await self.http.post('/api/public/review-preview',headers=self.auth(),json={**body,'store_id':None})
        self.assertEqual(len(r.json()['items']),1)
        r=await self.http.post('/api/public/review-preview',headers=self.auth(self.owner),json={**body,'store_id':str(self.stores[1]['_id'])})
        self.assertEqual(r.status_code,403)

    async def test_list_search_filters_pagination_availability(self):
        await self.apply([0,1])
        r=await self.http.get('/api/super/cooldowns',headers=self.auth(),params={'q':'Store 1','rating':5,'cooldown_status':'active','size':1,'sort':'store_name','direction':'asc'})
        self.assertEqual(r.status_code,200,r.text)
        self.assertEqual(r.json()['total'],1)
        self.assertEqual(r.json()['items'][0]['store_id'],str(self.stores[1]['_id']))
        r=await self.http.get(f"/api/super/cooldowns/stores/{self.stores[2]['_id']}/templates",headers=self.auth(),params={'availability':'available'})
        self.assertEqual(r.json()['total'],1)
        r=await self.http.get(f"/api/stores/{self.stores[2]['_id']}/reviews",headers=self.auth())
        self.assertEqual(r.status_code,200,r.text)
        self.assertIsNone(r.json()['templates'][0].get('next_eligible_at'))

    async def test_migration_idempotence_unknown_ownership_and_history(self):
        await self.db.migrations.delete_one({'_id':'store_cooldowns_v1'})
        ts=core.now()
        event={'template_id':self.t['_id'],'hash':self.t['hash'],'store_id':self.stores[0]['_id'],'copied_at':ts,'next_eligible_at':ts+timedelta(days=30)}
        await self.db.review_usage_events.insert_one(event)
        await self.db.review_usage.insert_one({'_id':self.t['hash'],'last_store_id':self.stores[1]['_id'],'last_template_id':self.t['_id'],'last_used_at':ts,'next_eligible_at':ts+timedelta(days=60)})
        await self.db.review_usage.insert_one({'_id':'unknown','next_eligible_at':ts+timedelta(days=90)})
        await cooldowns.migrate_cooldowns()
        self.assertEqual(await self.db.review_cooldowns.count_documents({}),2)
        self.assertEqual(await self.db.cooldown_migration_issues.count_documents({}),1)
        self.assertEqual(await self.db.review_usage.count_documents({}),2)
        self.assertEqual(await self.db.review_usage_events.count_documents({}),1)
        await self.operation({'action':'remove','scope':'global'})
        await cooldowns.migrate_cooldowns()
        self.assertEqual(await self.db.review_cooldowns.count_documents({'cooldown_status':'active'}),0)
        self.assertEqual((await self.suggest(store=2))['remaining'],1)

    async def test_concurrent_copy_has_one_winner_per_store(self):
        import asyncio
        body = {'template_id':str(self.t['_id']),'session_id':'parallel-copy-session'}
        results = await asyncio.gather(*[self.http.post('/api/public/stores/store-0/copy',json=body) for _ in range(4)])
        self.assertEqual(sorted(r.status_code for r in results),[200,409,409,409])
        self.assertEqual((await self.http.post('/api/public/stores/store-1/copy',json=body)).status_code,200)
        self.assertEqual(await self.db.review_cooldowns.count_documents({}),2)

    async def test_confirmation_skips_newer_cooldown(self):
        await self.apply([0])
        r=await self.http.post('/api/super/cooldowns/operations/preview',headers=self.auth(),json={'action':'remove','scope':'global'})
        op=r.json()['operation_id']
        await self.db.review_cooldowns.update_many({}, {'$inc':{'revision':1}})
        r=await self.http.post(f'/api/super/cooldowns/operations/{op}/confirm',headers=self.auth(),json={'confirmed':True})
        self.assertEqual(r.status_code,200,r.text)
        self.assertEqual(r.json()['affected'],0)
        self.assertEqual(r.json()['skipped'],1)
        self.assertEqual((await self.suggest())['items'],[])

    async def test_standalone_fallback_still_audits_and_isolates(self):
        from contextlib import asynccontextmanager
        @asynccontextmanager
        async def standalone():
            yield {}
        with patch.object(admin,'cooldown_transaction',standalone):
            await self.apply([0,1])
            await self.operation({'action':'remove','scope':'store-wide','store_ids':[str(self.stores[0]['_id'])]})
        self.assertEqual((await self.suggest())['remaining'],1)
        self.assertEqual((await self.suggest(store=1))['items'],[])
        self.assertEqual(await self.db.cooldown_audit_logs.count_documents({'outcome':'applied'}),3)

    async def test_preview_topics_and_unassigned_new_store(self):
        await self.db.review_topics.insert_many([
            {'key':'haircut','active':True,'industry':'salon','store_ids':[]},
            {'key':'coffee','active':True,'industry':'cafe','store_ids':[]},
            {'key':'private','active':True,'industry':'salon','store_ids':[self.stores[1]['_id']]}])
        r=await self.http.get('/api/public/review-preview/topics',headers=self.auth(),params={'industry':'salon'})
        self.assertEqual(r.status_code,200,r.text)
        self.assertEqual([t['key'] for t in r.json()],['haircut'])
        r=await self.http.get('/api/public/review-preview/topics',headers=self.auth(self.owner),params={'industry':'cafe','store_id':str(self.stores[0]['_id'])})
        self.assertEqual([t['key'] for t in r.json()],['haircut'])

    async def test_csv_tags_and_template_edit_preserve_store_cooldowns(self):
        import routes_super
        with patch.object(routes_super,'db',self.db):
            self.app.include_router(routes_super.router)
            raw=b'rating,text,language,tags,industry\n5,A wonderful haircut and friendly staff,en,Haircut; STAFF,salon\n'
            r=await self.http.post('/api/super/templates/import',headers=self.auth(),files={'file':('reviews.csv',raw,'text/csv')},data={'dry_run':'false'})
            self.assertEqual(r.status_code,200,r.text)
            imported=await self.db.review_templates.find_one({'source':'csv'})
            self.assertEqual(imported['tags'],['haircut','staff'])
            await self.apply([0,1],[imported])
            r=await self.http.patch(f"/api/super/templates/{imported['_id']}",headers=self.auth(),json={'text':'An updated review about haircut and staff','rating':5,'tags':['haircut','staff'],'is_global':True,'industry':'salon'})
            self.assertEqual(r.status_code,200,r.text)
            self.assertEqual(await self.db.review_cooldowns.count_documents({'review_template_id':imported['_id'],'cooldown_status':'active'}),2)
            self.assertEqual(await self.db.review_usage.count_documents({}),0)

    async def test_global_clear_spans_multiple_transaction_batches(self):
        templates=[self.t]+[await self.template(['haircut']) for _ in range(9)]
        applied=await self.apply([0,1,2],templates)
        self.assertEqual(applied['affected'],30)
        result=await self.operation({'action':'remove','scope':'global'})
        self.assertEqual(result['affected'],30)
        self.assertEqual(await self.db.review_cooldowns.count_documents({'cooldown_status':'active'}),0)
        self.assertEqual(await self.db.cooldown_audit_logs.count_documents({'outcome':'applied'}),60)
        op=await self.db.cooldown_operations.find_one({'action':'remove'})
        self.assertNotIn('targets',op)
        self.assertEqual(await self.db.cooldown_operation_targets.count_documents({'operation_id':op['_id']}),30)

    async def test_library_usage_survives_clearing_and_counts_across_stores(self):
        import routes_super
        with patch.object(routes_super,'db',self.db):
            self.app.include_router(routes_super.router)
            body={'template_id':str(self.t['_id']),'session_id':'library-test-session'}
            for s in [0,1]:
                self.assertEqual((await self.http.post(f'/api/public/stores/store-{s}/copy',json=body)).status_code,200)
            await self.operation({'action':'remove','scope':'global'})
            r=await self.http.get('/api/super/templates',headers=self.auth(),params={'usage':'available'})
            self.assertEqual(r.status_code,200,r.text)
            self.assertEqual(r.json()['items'][0]['uses'],2)
            self.assertIsNone(r.json()['items'][0].get('next_eligible_at'))
            r=await self.http.get('/api/super/templates',headers=self.auth(),params={'usage':'never'})
            self.assertEqual(r.json()['total'],0)

    async def test_review_language_switch_uses_only_exact_csv_language_and_tag_keys(self):
        texts={'en': self.t['text'], 'hi': 'बहुत अच्छा हेयरकट और अनुभव।', 'gu': 'ખૂબ સારો હેરકટ અને અનુભવ.'}
        for lang in ['hi','gu']:
            await self.template(['haircut'],language=lang,text=texts[lang])
            await self.template(['haircut','staff'],language=lang)
            await self.template(['haircut'],language=lang,rating=4)
        await self.template(['staff'],language='en')
        for lang in ['gu','hi','en']:
            result=await self.suggest(language=lang,topics=['haircut'])
            self.assertEqual([i['text'] for i in result['items']],[texts[lang]])
            regenerated=await self.suggest(language=lang,topics=['haircut'],regenerate=True,exclude_ids=[result['items'][0]['id']])
            self.assertTrue(regenerated['cycled'])
            self.assertEqual([i['text'] for i in regenerated['items']],[texts[lang]])
        empty=await self.suggest(language='gu',topics=['staff'])
        self.assertEqual(empty['items'],[])
        self.assertEqual(empty['message'],'No reviews available in this language for your selected topics. Try selecting different topics or another language.')

    async def test_preview_never_falls_back_to_another_review_language(self):
        await self.template(['haircut'],language='hi',text='साफ और सुंदर हेयरकट।')
        body={'rating':5,'language':'gu','topics':['haircut'],'session_id':'review-language-test','industry':'salon','store_id':str(self.stores[0]['_id'])}
        r=await self.http.post('/api/public/review-preview',headers=self.auth(),json=body)
        self.assertEqual(r.status_code,200,r.text)
        self.assertEqual(r.json()['items'],[])
        self.assertEqual(r.json()['message'],public.NO_REVIEWS_MESSAGE)
