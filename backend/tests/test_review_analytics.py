"""Real aggregation integration tests; writes only fresh disposable rva_* DBs."""
import os
import sys
import unittest
from pathlib import Path
from datetime import timedelta
from uuid import uuid4
from unittest.mock import patch
from dotenv import load_dotenv
load_dotenv(Path(__file__).resolve().parents[1] / '.env')
os.environ.setdefault('MONGO_URL','mongodb://localhost:27017')
os.environ.setdefault('DB_NAME','unused_analytics_test_default')
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from bson import ObjectId
from fastapi import FastAPI
from httpx import AsyncClient, ASGITransport
from motor.motor_asyncio import AsyncIOMotorClient
import core
import routes_review_analytics as analytics
import routes_public as public
import review_cooldowns as cooldowns


@unittest.skipUnless(os.environ.get('RUN_REVIEW_DB_TESTS')=='1','Set RUN_REVIEW_DB_TESTS=1 for disposable database integration tests')
class ReviewAnalyticsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.name='rva_'+uuid4().hex
        self.client=AsyncIOMotorClient(os.environ['MONGO_URL'],serverSelectionTimeoutMS=5000)
        self.db=self.client[self.name]
        self.patches=[patch.object(module,'db',self.db) for module in (core,analytics,public,cooldowns)]
        for item in self.patches:item.start()
        self.addAsyncCleanup(self.cleanup)
        await cooldowns.migrate_cooldowns()
        self.ts=core.now()
        self.stores=[{'_id':ObjectId(),'name':name,'slug':name.lower(),'industry':industry,'status':status,
            'features':{'reviews':True},'enabled_languages':langs,'created_at':self.ts-timedelta(days=200)}
            for name,industry,status,langs in [('Alpha','salon','active',['en','hi','gu']),('Beta','salon','active',['en','hi','gu']),('Cafe','cafe','suspended',['en']),('Empty','other','active',['en'])]]
        await self.db.stores.insert_many(self.stores)
        self.sa={'_id':ObjectId(),'role':'super_admin','email':'analytics-admin@example.test','name':'Analytics Admin'}
        self.owner={'_id':ObjectId(),'role':'store_admin','email':'analytics-owner@example.test'}
        await self.db.users.insert_many([self.sa,self.owner])
        self.app=FastAPI();self.app.include_router(analytics.router);self.app.include_router(public.router)
        self.http=AsyncClient(transport=ASGITransport(app=self.app),base_url='http://test')
        self.en=await self.template('en');self.hi=await self.template('hi');self.gu=await self.template('gu')
        self.common=await self.template('en',industry='',updated_at=self.ts)
        self.assigned=await self.template('en',is_global=False,industry='cafe',store_ids=[self.stores[0]['_id']])
        self.for_b=await self.template('en',is_global=False,store_ids=[self.stores[1]['_id']])
        self.cafe=await self.template('en',industry='cafe')
        self.inactive=await self.template('hi',active=False)
        for store,template,status,days in [(0,self.en,'active',10),(1,self.hi,'active',10),(0,self.hi,'active',-1),(0,self.gu,'cleared',10),(2,self.cafe,'active',-1),(0,self.cafe,'active',10),(0,self.inactive,'active',10)]:
            await self.db.review_cooldowns.insert_one({'_id':cooldowns.cooldown_key(self.stores[store]['_id'],template['_id']),
                'store_id':self.stores[store]['_id'],'review_template_id':template['_id'],'cooldown_status':status,
                'cooldown_expires_at':self.ts+timedelta(days=days)})
        await self.event(0,self.en);await self.event(0,self.en,days=2)
        await self.event(0,self.hi,snapshot=False,days=3)
        await self.event(0,self.gu);await self.event(1,self.en);await self.event(2,self.cafe)
        await self.event(0,self.inactive,days=50)
        await self.event(ObjectId(),self.en)
        await self.event(0,self.common,snapshot=False)
        await self.event(0,{'_id':ObjectId(),'hash':'deleted-template','rating':5},snapshot=False)

    async def cleanup(self):
        if hasattr(self,'http'):await self.http.aclose()
        assert self.name.startswith('rva_') and len(self.name)==36
        await self.client.drop_database(self.name);self.client.close()
        for item in reversed(self.patches):item.stop()

    async def template(self,language,**extra):
        text='Actual analytics fixture '+uuid4().hex
        row={'_id':ObjectId(),'text':text,'hash':core.text_hash(text),'rating':5,'language':language,'tags':['haircut'],
            'active':True,'is_global':True,'industry':'salon','store_ids':[],'created_at':self.ts-timedelta(days=100),**extra}
        await self.db.review_templates.insert_one(row);return row

    async def event(self,store,template,snapshot=True,days=1):
        row={'_id':ObjectId(),'store_id':self.stores[store]['_id'] if isinstance(store,int) else store,
            'template_id':template['_id'],'hash':template['hash'],'rating':template['rating'],
            'copied_at':self.ts-timedelta(days=days),'next_eligible_at':self.ts+timedelta(days=10)}
        if snapshot:row.update(language=template['language'],text=template['text'],tags=template['tags'],snapshot_version=1)
        await self.db.review_usage_events.insert_one(row);return row

    def auth(self,user=None):return {'Authorization':'Bearer '+core.make_token(str((user or self.sa)['_id']),'access')}

    async def get(self,path='',**params):
        r=await self.http.get('/api/super/review-analytics'+path,params=params,headers=self.auth())
        self.assertEqual(r.status_code,200,r.text);return r.json()

    async def test_global_counts_scope_isolation_and_orphan_reconciliation(self):
        result=await self.get('/overview');s=result['summary']
        self.assertEqual((s['total_stores'],s['distinct_templates'],s['total_templates'],s['available'],s['cooldown']),(4,7,13,11,2))
        self.assertEqual((s['total_uses'],s['unique_used']),(10,9))
        self.assertEqual(result['quality']['unassigned_store_uses'],1)
        self.assertEqual(result['quality']['unclassified_language_uses'],2)
        self.assertEqual(sum(row['total_uses'] for row in result['comparisons'])+result['quality']['unassigned_store_uses'],s['total_uses'])
        self.assertEqual(sum(row['total_templates'] for row in result['languages']),13)
        self.assertEqual(sum(row['total_uses'] for row in result['languages']),10)

    async def test_store_and_language_breakdowns_with_repeated_use(self):
        a=(await self.get('/stores/'+str(self.stores[0]['_id'])))['store']
        self.assertEqual((a['total_templates'],a['available'],a['cooldown'],a['total_uses'],a['unique_used']),(5,4,1,7,6))
        self.assertEqual(a['usage_percentage'],120)
        langs={r['language']:r for r in a['languages']}
        self.assertEqual((langs['en']['total_templates'],langs['en']['cooldown'],langs['en']['total_uses']),(3,1,2))
        self.assertEqual((langs['hi']['total_templates'],langs['hi']['cooldown'],langs['hi']['total_uses']),(1,0,2))
        self.assertEqual(langs['unknown']['total_uses'],2)
        for row in a['languages']:self.assertEqual(row['available']+row['cooldown'],row['total_templates'])
        b=(await self.get('/stores/'+str(self.stores[1]['_id'])))['store']
        self.assertEqual(b['cooldown'],1);self.assertEqual(b['languages'][0]['cooldown'],0)

    async def test_filters_dates_percentages_and_no_double_counting(self):
        await self.db.analytics_events.insert_many([{'type':'suggestion_copy','store_id':self.stores[0]['_id'],'created_at':self.ts} for _ in range(20)])
        await self.db.review_usage.insert_one({'_id':'legacy','uses':100})
        result=await self.get('/overview',period='7',industry='salon',language='en',status='active')
        self.assertEqual(result['summary']['total_uses'],3)
        self.assertEqual(result['summary']['total_templates'],6)
        self.assertEqual(result['summary']['cooldown'],1)
        self.assertEqual(result['summary']['unique_used'],2)
        self.assertEqual(result['summary']['usage_percentage'],33.33)
        self.assertEqual(result['comparison']['total_uses'],0)
        self.assertIsNone(result['comparison']['change_percentage'])
        empty=await self.get('/overview',q='No such store')
        self.assertEqual(empty['summary']['total_stores'],0);self.assertEqual(empty['summary']['usage_percentage'],0)

    async def test_language_unknown_attribution_and_copy_snapshot_survives_edits(self):
        result=await self.get('/languages');langs={r['language']:r for r in result['items']}
        self.assertEqual([langs[key]['total_uses'] for key in ['en','hi','gu','unknown']],[5,2,1,2])
        await self.db.review_templates.update_one({'_id':self.en['_id']},{'$set':{'language':'gu','updated_at':self.ts}})
        result=await self.get('/usage-history',template_id=str(self.en['_id']))
        self.assertTrue(all(r['language']=='en' and r['language_attribution']=='copy_snapshot' for r in result['items']))
        self.assertTrue(all(r['text']==self.en['text'] for r in result['items']))

    async def test_history_pagination_filters_current_cooldown_and_deleted_data(self):
        result=await self.get('/usage-history',usage_status='active',store_id=str(self.stores[0]['_id']))
        self.assertEqual(result['total'],3)  # History retains retired-template copies too.
        self.assertTrue(all(r['usage_status']=='successful' and r['current_cooldown_status']=='active' for r in result['items']))
        deleted=await self.get('/usage-history',language='unknown')
        self.assertEqual(deleted['total'],2)
        self.assertTrue(all(r.get('text') is None for r in deleted['items']))
        one=await self.get('/usage-history',size=2,page=1);two=await self.get('/usage-history',size=2,page=2)
        self.assertEqual(one['total'],10);self.assertFalse({r['id'] for r in one['items']} & {r['id'] for r in two['items']})

    async def test_store_sort_pagination_and_zero_denominators(self):
        first=await self.get('/stores',size=2,page=1,sort='usage_percentage',direction='desc')
        second=await self.get('/stores',size=2,page=2,sort='usage_percentage',direction='desc')
        self.assertEqual(first['total'],4);self.assertEqual(first['items'][0]['name'],'Alpha')
        self.assertFalse({r['id'] for r in first['items']} & {r['id'] for r in second['items']})
        empty=await self.get('/stores/'+str(self.stores[3]['_id']),language='hi')
        self.assertEqual(empty['store']['total_templates'],0);self.assertEqual(empty['store']['usage_percentage'],0)

    async def test_trends_match_events_and_timezone_custom_dates(self):
        all_time=await self.get('/trends');self.assertEqual(sum(r['total'] for r in all_time['items']),10)
        recent=await self.get('/trends',period='7');self.assertEqual(len(recent['items']),7)
        self.assertEqual(sum(r['total'] for r in recent['items']),9)
        for row in recent['items']:self.assertEqual(row['total'],sum(row[key] for key in analytics.LANGUAGES))
        day=(self.ts.astimezone(analytics.TZ)-timedelta(days=1)).date().isoformat()
        data=await self.get('/trends',period='custom',start=day,end=day)
        self.assertEqual(len(data['items']),1);self.assertEqual(data['items'][0]['date'],day)
        self.assertEqual(data['range']['timezone'],'Asia/Kolkata')

    async def test_every_endpoint_rejects_store_admins_and_unauthenticated_users(self):
        paths=['/overview','/stores','/languages','/usage-history','/trends','/options','/stores/'+str(self.stores[0]['_id']),'/stores/'+str(self.stores[0]['_id'])+'/languages']
        for path in paths:
            for headers,code in [({},401),(self.auth(self.owner),403)]:
                r=await self.http.get('/api/super/review-analytics'+path,headers=headers)
                self.assertEqual(r.status_code,code,r.text)

    async def test_validation_rejects_invalid_ids_dates_and_sort(self):
        for params in [{'store_id':'bad-id'},{'store_id':str(ObjectId())},{'period':'custom','start':'2026-99-99','end':'2026-01-01'},
                       {'period':'custom','start':'2026-02-02','end':'2026-01-01'},{'period':'custom','start':'2025-01-01','end':'2026-11-27'}, {'language':'fr'}]:
            r=await self.http.get('/api/super/review-analytics/overview',params=params,headers=self.auth())
            self.assertIn(r.status_code,[404,422],r.text)
        r=await self.http.get('/api/super/review-analytics/stores',params={'sort':'$where'},headers=self.auth());self.assertEqual(r.status_code,422)

    async def test_copy_records_immutable_language_text_and_tags(self):
        r=await self.http.post('/api/public/stores/alpha/copy',json={'template_id':str(self.gu['_id']),'session_id':'analytics-copy-session'})
        self.assertEqual(r.status_code,200,r.text)
        event=await self.db.review_usage_events.find_one({'session_id':'analytics-copy-session'})
        self.assertEqual((event['language'],event['text'],event['tags'],event['snapshot_version']),('gu',self.gu['text'],['haircut'],1))

    async def test_large_library_aggregates_and_paginates_without_losing_uses(self):
        await self.db.stores.insert_many([{'_id':ObjectId(),'name':f'Extra {i:03d}','industry':'other','status':'active','enabled_languages':['en']} for i in range(60)])
        template_docs=[]
        for i in range(150):
            text=f'Large library actual fixture {i}'
            template_docs.append({'_id':ObjectId(),'text':text,'hash':core.text_hash(text),'language':'gu','rating':5,'active':True,
                'is_global':False,'store_ids':[self.stores[0]['_id']],'industry':'salon','created_at':self.ts-timedelta(days=100)})
        await self.db.review_templates.insert_many(template_docs)
        await self.db.review_usage_events.insert_many([{'_id':ObjectId(),'store_id':self.stores[0]['_id'],'template_id':self.en['_id'],
            'hash':self.en['hash'],'language':'en','rating':5,'copied_at':self.ts-timedelta(days=1)} for _ in range(500)])
        result=await self.get('/overview')
        self.assertEqual(result['summary']['total_uses'],510)
        self.assertEqual(result['summary']['unique_used'],9)
        self.assertEqual(result['summary']['total_templates'],223)
        self.assertEqual(result['summary']['distinct_templates'],157)
        pages=[await self.get('/stores',page=page,size=25) for page in [1,2,3]]
        self.assertTrue(all(p['total']==64 for p in pages));self.assertEqual(sum(len(p['items']) for p in pages),64)
        self.assertEqual(len({row['id'] for p in pages for row in p['items']}),64)
        options=await self.get('/options',page=2);self.assertEqual(len(options['stores']),14)
        self.assertEqual(options['store_total'],64)

    async def test_custom_dates_include_kolkata_midnight_and_reject_future(self):
        from datetime import datetime, time
        day=(self.ts.astimezone(analytics.TZ)-timedelta(days=4)).date()
        midnight=datetime.combine(day,time.min,analytics.TZ)
        for offset in [-1,0,86399,86400]:
            await self.db.review_usage_events.insert_one({'store_id':self.stores[0]['_id'],'template_id':self.assigned['_id'],
                'language':'en','copied_at':midnight+timedelta(seconds=offset),'rating':4})
        data=await self.get('/usage-history',period='custom',start=day.isoformat(),end=day.isoformat(),rating=4)
        self.assertEqual(data['total'],2)
        tomorrow=(self.ts.astimezone(analytics.TZ)+timedelta(days=1)).date().isoformat()
        response=await self.http.get('/api/super/review-analytics/overview',params={'period':'custom','start':tomorrow,'end':tomorrow},headers=self.auth())
        self.assertEqual(response.status_code,422)

    async def test_disabled_review_languages_never_count_as_available_inventory(self):
        await self.template('hi',industry='')
        overview=await self.get('/overview')
        self.assertEqual(overview['summary']['total_templates'],15)
        self.assertEqual(overview['summary']['distinct_templates'],8)
        cafe=(await self.get('/stores/'+str(self.stores[2]['_id']),language='hi'))['store']
        self.assertEqual((cafe['total_templates'],cafe['available'],cafe['cooldown']),(0,0,0))
        alpha=(await self.get('/stores/'+str(self.stores[0]['_id']),language='hi'))['store']
        self.assertEqual(alpha['total_templates'],2)

    async def test_store_list_remaining_inventory_and_low_stock_sort_before_pagination(self):
        import routes_super
        self.app.include_router(routes_super.router)
        await self.db.stores.update_one({'_id':self.stores[3]['_id']},{'$set':{'enabled_languages':['gu']}})
        extra=[]
        for name,total,blocked in [('LowMany',10,8),('Few',2,1)]:
            sid=ObjectId()
            await self.db.stores.insert_one({'_id':sid,'name':name,'slug':name.lower(),'industry':'other','status':'active','enabled_languages':['gu']})
            extra.append(sid)
            for index in range(total):
                template=await self.template('gu',is_global=False,store_ids=[sid])
                if index < blocked:
                    await self.db.review_cooldowns.insert_one({'_id':cooldowns.cooldown_key(sid,template['_id']),
                        'store_id':sid,'review_template_id':template['_id'],'cooldown_status':'active',
                        'cooldown_expires_at':self.ts+timedelta(days=10)})
        with patch.object(routes_super,'db',self.db):
            pages=[]
            for page in [1,2,3]:
                response=await self.http.get('/api/super/stores',params={'sort':'reviews_remaining','size':2,'page':page},headers=self.auth())
                self.assertEqual(response.status_code,200,response.text)
                self.assertEqual(response.json()['total'],6)
                pages.extend(response.json()['items'])
            self.assertEqual([row['name'] for row in pages],['Empty','LowMany','Few','Alpha','Beta','Cafe'])
            self.assertEqual([row['review_remaining_percentage'] for row in pages],[0,20,50,80,80,100])
            for row in pages:
                self.assertEqual(row['review_available']+row['review_cooldown'],row['review_total'])
            response=await self.http.get('/api/super/stores',params={'sort':'reviews_remaining','q':'lowmany','status':'active'},headers=self.auth())
            self.assertEqual([row['id'] for row in response.json()['items']],[str(extra[0])])
            response=await self.http.get('/api/super/stores',params={'sort':'invalid'},headers=self.auth())
            self.assertEqual(response.status_code,422)

    async def test_global_store_review_alerts_include_40_percent_and_empty_stores(self):
        import routes_super
        self.app.include_router(routes_super.router)
        with patch.object(routes_super,'db',self.db):
            path='/api/super/stores/review-alerts'
            for headers,code in [({},401),(self.auth(self.owner),403)]:
                response=await self.http.get(path,headers=headers)
                self.assertEqual(response.status_code,code)
            self.assertEqual((await self.http.get(path,headers=self.auth())).json()['count'],0)
            # Alpha has 5 eligible templates: block 3 to leave exactly 40%.
            for template in [self.hi,self.gu]:
                await self.db.review_cooldowns.update_one({'store_id':self.stores[0]['_id'],'review_template_id':template['_id']},
                    {'$set':{'cooldown_status':'active','cooldown_expires_at':self.ts+timedelta(days=10)}})
            response=await self.http.get(path,headers=self.auth())
            self.assertEqual(response.json(),{'count':1,'threshold_percentage':40})
            # Active stores with zero inventory also count; suspended stores do not.
            await self.db.stores.update_one({'_id':self.stores[3]['_id']},{'$set':{'enabled_languages':['gu']}})
            await self.db.stores.insert_many([{'name':f'Empty alert {i}','industry':'other','status':'suspended','enabled_languages':['gu']} for i in range(8)])
            self.assertEqual((await self.http.get(path,headers=self.auth())).json()['count'],2)
            # Suspending removes a low-review store; reactivation includes it again.
            await self.db.stores.update_one({'_id':self.stores[0]['_id']},{'$set':{'status':'suspended'}})
            self.assertEqual((await self.http.get(path,headers=self.auth())).json()['count'],1)
            await self.db.stores.update_one({'_id':self.stores[0]['_id']},{'$set':{'status':'active'}})
            self.assertEqual((await self.http.get(path,headers=self.auth())).json()['count'],2)
            # A cooldown expiring restores Alpha above the threshold immediately.
            await self.db.review_cooldowns.update_one({'store_id':self.stores[0]['_id'],'review_template_id':self.hi['_id']},
                {'$set':{'cooldown_expires_at':self.ts-timedelta(days=1)}})
            self.assertEqual((await self.http.get(path,headers=self.auth())).json()['count'],1)

    async def test_bulk_template_delete_preserves_history_and_audits_selection(self):
        import routes_super
        self.app.include_router(routes_super.router)
        before_events=await self.db.review_usage_events.count_documents({})
        before_cooldowns=await self.db.review_cooldowns.count_documents({})
        sole=await self.template('gu',is_global=False,store_ids=[self.stores[0]['_id']])
        ids=[str(self.assigned['_id']),str(sole['_id']),str(self.assigned['_id']),str(ObjectId())]
        with patch.object(routes_super,'db',self.db):
            response=await self.http.post('/api/super/templates/bulk-delete',json={'template_ids':ids},headers=self.auth())
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(response.json(),{'deleted':2,'requested':3,'unassigned':0,'removed':2,'skipped':0})
        self.assertIsNone(await self.db.review_templates.find_one({'_id':self.assigned['_id']}))
        self.assertIsNotNone(await self.db.review_templates.find_one({'_id':self.gu['_id']}))
        self.assertEqual(await self.db.review_usage_events.count_documents({}),before_events)
        self.assertEqual(await self.db.review_cooldowns.count_documents({}),before_cooldowns)
        record=await self.db.audit_logs.find_one({'action':'template.bulk_delete'})
        self.assertEqual(record['meta']['deleted'],2)
        self.assertEqual(set(record['meta']['template_ids']),set(ids))

    async def test_bulk_template_delete_validates_before_mutating_and_requires_super_admin(self):
        import routes_super
        self.app.include_router(routes_super.router)
        count=await self.db.review_templates.count_documents({})
        path='/api/super/templates/bulk-delete'
        with patch.object(routes_super,'db',self.db):
            for headers,code in [({},401),(self.auth(self.owner),403)]:
                response=await self.http.post(path,json={'template_ids':[str(self.en['_id'])]},headers=headers)
                self.assertEqual(response.status_code,code)
            for ids in [[],[str(self.en['_id']),'invalid'],[str(self.en['_id'])]*1001]:
                response=await self.http.post(path,json={'template_ids':ids},headers=self.auth())
                self.assertIn(response.status_code,[400,422],response.text)
        self.assertEqual(await self.db.review_templates.count_documents({}),count)

    async def test_store_delete_all_clears_every_assignment_without_affecting_other_stores(self):
        import routes_super
        self.app.include_router(routes_super.router)
        sid,other=self.stores[0]['_id'],self.stores[1]['_id']
        shared=await self.template('gu',is_global=False,store_ids=[sid,other])
        global_assigned=await self.template('hi',store_ids=[sid])
        await self.template('hi',is_global=False,active=False,store_ids=[sid])
        for _ in range(30):await self.template('gu',is_global=False,store_ids=[sid])
        history=await self.db.review_usage_events.count_documents({})
        cooldowns_before=await self.db.review_cooldowns.count_documents({})
        before=(await self.get('/stores/'+str(other)))['store']['total_templates']
        base='/api/super/stores/'+str(sid)+'/templates/'
        with patch.object(routes_super,'db',self.db):
            preview=await self.http.get(base+'delete-all-preview',headers=self.auth())
            self.assertEqual(preview.status_code,200,preview.text)
            self.assertEqual((preview.json()['total'],preview.json()['delete_count'],preview.json()['unassign_count']),(39,32,7))
            response=await self.http.post(base+'delete-all',headers=self.auth())
            self.assertEqual(response.status_code,200,response.text)
            self.assertEqual(response.json(),{'store_id':str(sid),'deleted':32,'unassigned':7,'removed':39,'skipped':0})
            again=await self.http.post(base+'delete-all',headers=self.auth())
            self.assertEqual(again.json()['removed'],0)
        self.assertEqual(await self.db.review_templates.count_documents({'store_ids':sid}),0)
        self.assertIsNone(await self.db.review_templates.find_one({'_id':self.assigned['_id']}))
        self.assertEqual((await self.db.review_templates.find_one({'_id':shared['_id']}))['store_ids'],[other])
        self.assertTrue((await self.db.review_templates.find_one({'_id':global_assigned['_id']}))['is_global'])
        self.assertIsNotNone(await self.db.review_templates.find_one({'_id':self.common['_id']}))
        self.assertEqual((await self.get('/stores/'+str(other)))['store']['total_templates'],before)
        self.assertEqual(await self.db.review_usage_events.count_documents({}),history)
        self.assertEqual(await self.db.review_cooldowns.count_documents({}),cooldowns_before)
        audit=await self.db.audit_logs.find_one({'action':'template.store_remove_all','meta.removed':39})
        self.assertEqual(audit['store_id'],sid)
        store_metrics=(await self.get('/stores/'+str(sid)))['store']
        self.assertEqual((store_metrics['total_templates'],store_metrics['available'],store_metrics['availability_percentage']),(0,0,0))
        with patch.object(routes_super,'db',self.db):
            library=await self.http.get('/api/super/templates',params={'store_id':str(sid)},headers=self.auth())
            self.assertEqual(library.json()['total'],0)
            alerts=await self.http.get('/api/super/stores/review-alerts',headers=self.auth())
            self.assertEqual(alerts.json()['count'],1)
            listing=await self.http.get('/api/super/stores',params={'q':'Alpha'},headers=self.auth())
            self.assertEqual(listing.json()['items'][0]['review_remaining_percentage'],0)
        self.assertEqual(await self.db.review_templates.count_documents(public.template_scope(self.stores[0])),0)

    async def test_store_delete_all_also_removes_disabled_languages(self):
        import routes_super
        self.app.include_router(routes_super.router)
        sid = self.stores[0]['_id']
        self.stores[0]['enabled_languages'] = ['en']
        await self.db.stores.update_one({'_id': sid}, {'$set': {'enabled_languages': ['en']}})
        disabled = await self.template('gu', is_global=False, active=False, store_ids=[sid])
        expected = await self.db.review_templates.count_documents(public.template_scope(self.stores[0]))
        other_before = await self.db.review_templates.count_documents(public.template_scope(self.stores[1]))
        base = '/api/super/stores/' + str(sid) + '/templates/'
        with patch.object(routes_super, 'db', self.db):
            preview = await self.http.get(base + 'delete-all-preview', headers=self.auth())
            self.assertEqual(preview.status_code, 200, preview.text)
            self.assertEqual(preview.json()['total'], expected)
            response = await self.http.post(base + 'delete-all', headers=self.auth())
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()['removed'], expected)
        self.assertEqual(await self.db.review_templates.count_documents(public.template_scope(self.stores[0])), 0)
        self.assertIsNone(await self.db.review_templates.find_one({'_id': disabled['_id']}))
        self.assertEqual(await self.db.review_templates.count_documents(public.template_scope(self.stores[1])), other_before)
        await self.db.stores.update_one({'_id': sid}, {'$set': {'enabled_languages': ['en', 'hi', 'gu']}})
        self.stores[0]['enabled_languages'] = ['en', 'hi', 'gu']
        self.assertEqual(await self.db.review_templates.count_documents(public.template_scope(self.stores[0])), 0)

    async def test_store_delete_all_permissions_and_store_validation(self):
        import routes_super
        self.app.include_router(routes_super.router)
        with patch.object(routes_super,'db',self.db):
            for method,suffix in [('get','delete-all-preview'),('post','delete-all')]:
                for headers,status in [({},401),(self.auth(self.owner),403)]:
                    response=await getattr(self.http,method)('/api/super/stores/'+str(self.stores[0]['_id'])+'/templates/'+suffix,headers=headers)
                    self.assertEqual(response.status_code,status)
                for sid in ['invalid',str(ObjectId())]:
                    response=await getattr(self.http,method)('/api/super/stores/'+sid+'/templates/'+suffix,headers=self.auth())
                    self.assertEqual(response.status_code,404)
        self.assertIsNotNone(await self.db.review_templates.find_one({'_id':self.assigned['_id']}))

    async def test_shared_review_is_only_removed_from_selected_store_until_all_stores_blocked(self):
        import routes_super
        self.app.include_router(routes_super.router)
        sid,other=self.stores[0]['_id'],self.stores[1]['_id']
        shared=await self.template('gu',is_global=False,store_ids=[sid,other])
        await self.db.review_cooldowns.insert_one({'store_id':sid,'review_template_id':shared['_id'],
            'cooldown_status':'active','cooldown_expires_at':self.ts+timedelta(days=10)})
        path='/api/super/templates/'+str(shared['_id'])
        with patch.object(routes_super,'db',self.db):
            response=await self.http.delete(path,headers=self.auth())
            self.assertEqual(response.status_code,409)
            response=await self.http.delete(path,params={'store_id':str(sid)},headers=self.auth())
            self.assertEqual(response.status_code,200,response.text)
            self.assertEqual((response.json()['deleted'],response.json()['unassigned']),(0,1))
            kept=await self.db.review_templates.find_one({'_id':shared['_id']})
            self.assertEqual(kept['store_ids'],[other]);self.assertEqual(kept['excluded_store_ids'],[sid])
            self.assertIsNone(await self.db.review_templates.find_one({'_id':shared['_id'],**public.template_scope(self.stores[0])}))
            self.assertIsNotNone(await self.db.review_templates.find_one({'_id':shared['_id'],**public.template_scope(self.stores[1])}))
            # Explicit re-assignment restores the same identity and existing cooldown.
            response=await self.http.post('/api/super/templates/assign',json={'store_ids':[str(sid)],'template_ids':[str(shared['_id'])]},headers=self.auth())
            self.assertEqual(response.status_code,200,response.text)
            self.assertIsNotNone(await self.db.review_templates.find_one({'_id':shared['_id'],**public.template_scope(self.stores[0])}))
            for status,expiry in [('active',-1),('cleared',10),('active',10)]:
                await self.db.review_cooldowns.update_one({'store_id':other,'review_template_id':shared['_id']},
                    {'$set':{'cooldown_status':status,'cooldown_expires_at':self.ts+timedelta(days=expiry)}},upsert=True)
                if status!='active' or expiry<0:
                    response=await self.http.delete(path,headers=self.auth());self.assertEqual(response.status_code,409)
            response=await self.http.delete(path,headers=self.auth())
            self.assertEqual(response.status_code,200,response.text);self.assertEqual(response.json()['deleted'],1)
        self.assertIsNone(await self.db.review_templates.find_one({'_id':shared['_id']}))
        self.assertEqual(await self.db.review_cooldowns.count_documents({'review_template_id':shared['_id']}),2)

    async def test_store_filtered_bulk_removal_and_global_exclusions_reconcile_every_view(self):
        import routes_super
        self.app.include_router(routes_super.router)
        sid=self.stores[0]['_id'];tid=self.en['_id']
        with patch.object(routes_super,'db',self.db):
            before=await self.http.get('/api/super/templates',params={'store_id':str(sid)},headers=self.auth())
            self.assertIn(str(tid),[t['id'] for t in before.json()['items']])
            response=await self.http.post('/api/super/templates/bulk-delete',json={'template_ids':[str(tid)],'store_id':str(sid)},headers=self.auth())
            self.assertEqual(response.status_code,200,response.text)
            self.assertEqual((response.json()['deleted'],response.json()['unassigned']),(0,1))
            after=await self.http.get('/api/super/templates',params={'store_id':str(sid)},headers=self.auth())
            self.assertNotIn(str(tid),[t['id'] for t in after.json()['items']])
        a=(await self.get('/stores/'+str(sid)))['store']
        b=(await self.get('/stores/'+str(self.stores[1]['_id'])))['store']
        self.assertEqual((a['total_templates'],a['cooldown'],b['total_templates']),(4,0,5))
        self.assertIsNotNone(await self.db.review_templates.find_one({'_id':tid}))
        overview=await self.get('/overview',store_id=str(sid))
        self.assertEqual(overview['summary']['distinct_templates'],4)
        # Direct copy cannot bypass removal, including after cooldown is cleared.
        await self.db.review_cooldowns.update_many({'store_id':sid},{'$set':{'cooldown_status':'cleared'}})
        copied=await self.http.post('/api/public/stores/alpha/copy',json={'template_id':str(tid),'session_id':'removed-global-test'})
        self.assertEqual(copied.status_code,404,copied.text)


    async def test_rating_inventory_and_cooldown_percentages_are_store_specific(self):
        sid = str(self.stores[0]['_id'])
        four = await self.template('en', rating=4)
        await self.template('en', rating=3, active=False)
        result = await self.get('/overview', store_id=sid)
        ratings = {r['rating']: r for r in result['ratings']}
        self.assertEqual((ratings[5]['total_templates'], ratings[5]['available'], ratings[5]['cooldown']), (5, 4, 1))
        self.assertEqual(ratings[5]['cooldown_percentage'], 20)
        self.assertEqual((ratings[4]['total_templates'], ratings[4]['cooldown']), (1, 0))
        self.assertEqual(ratings[3]['total_templates'], 0)
        for rating in ratings.values():
            self.assertEqual(rating['available']+rating['cooldown'], rating['total_templates'])
        stores = await self.get('/stores', store_id=sid)
        self.assertEqual(stores['items'][0]['ratings'], result['ratings'])
        inventory = await self.get('/inventory', store_id=sid, rating=5, availability='cooldown')
        self.assertEqual(inventory['total'], 1)
        row = inventory['items'][0]
        self.assertEqual(row['template_id'], str(self.en['_id']))
        self.assertEqual(row['text'], self.en['text'])
        self.assertEqual(row['tags'], ['haircut'])
        self.assertTrue(row['in_cooldown'])
        self.assertTrue(row['cooldown_expires_at'])
        other = await self.get('/inventory', store_id=str(self.stores[1]['_id']), rating=5, availability='available')
        self.assertIn(str(self.en['_id']), [r['template_id'] for r in other['items']])
        searched = await self.get('/inventory', store_id=sid, text=four['text'], size=1)
        self.assertEqual(searched['total'], 1)
        self.assertEqual(searched['items'][0]['template_id'], str(four['_id']))
        empty = await self.get('/inventory', store_id=sid, rating=1)
        self.assertEqual((empty['items'], empty['total']), ([], 0))
        global_result = await self.get('/overview')
        self.assertEqual(sum(r['total_templates'] for r in global_result['ratings']), global_result['summary']['total_templates'])

    async def test_inventory_authorization_validation_and_pagination(self):
        path = '/api/super/review-analytics/inventory'
        for headers, expected in [({}, 401), (self.auth(self.owner), 403)]:
            response = await self.http.get(path, headers=headers)
            self.assertEqual(response.status_code, expected)
        for params in [{'rating':6}, {'availability':'invalid'}, {'page':0}, {'size':101}, {'store_id':'bad'}]:
            response = await self.http.get(path, params=params, headers=self.auth())
            self.assertEqual(response.status_code, 422, response.text)
        first = await self.get('/inventory', size=2)
        second = await self.get('/inventory', size=2, page=2)
        self.assertEqual(first['total'], 13)
        self.assertEqual(len(second['items']), 2)
        keys = lambda rows: {(r['store_id'], r['template_id']) for r in rows}
        self.assertFalse(keys(first['items']) & keys(second['items']))
