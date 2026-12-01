"""Real MongoDB tests against fresh disposable oat_* databases only."""
import asyncio
import os
import sys
import unittest
from pathlib import Path
from uuid import uuid4
from unittest.mock import patch, AsyncMock
from dotenv import load_dotenv
load_dotenv(Path(__file__).resolve().parents[1] / ".env")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bson import ObjectId
from fastapi import FastAPI
from httpx import AsyncClient, ASGITransport
from motor.motor_asyncio import AsyncIOMotorClient
import core
import routes_public
import routes_v3_public as public
import routes_v3_store as admin
import routes_super as super_routes
import store_customers


@unittest.skipUnless(os.environ.get("RUN_REVIEW_DB_TESTS") == "1", "Requires isolated MongoDB test opt-in")
class OfferAccountControls(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.client = AsyncIOMotorClient(os.environ["MONGO_URL"], serverSelectionTimeoutMS=10000)
        self.name = "oat_" + uuid4().hex
        self.db = self.client[self.name]
        self.addAsyncCleanup(self.cleanup)
        self.patches = [patch.object(module, "db", self.db) for module in (core, routes_public, public, admin, super_routes, store_customers)]
        for item in self.patches: item.start()
        await self.db.loyalty_accounts.create_index([("store_id",1),("customer_id",1)],unique=True)
        await self.db.loyalty_transactions.create_index("key",unique=True)
        await self.db.offer_redemptions.create_index([("store_id",1),("code",1)],unique=True)
        self.store = {"_id":ObjectId(),"slug":"test-store","name":"Test store","status":"active","features":{"offers":True,"points":True},"owner_permissions":{}}
        self.other = {**self.store,"_id":ObjectId(),"slug":"other-store"}
        await self.db.stores.insert_many([self.store,self.other])
        self.owner = {"_id":ObjectId(),"email":"owner@example.test","role":"store_admin","active":True,"password_hash":core.hash_password("original-pass")}
        self.super = {**self.owner,"_id":ObjectId(),"email":"super@example.test","role":"super_admin"}
        self.customer = {**self.owner,"_id":ObjectId(),"email":"customer@example.test","name":"Test Customer","phone":"9876543210","role":"customer"}
        self.stranger = {**self.owner,"_id":ObjectId(),"email":"stranger@example.test"}
        await self.db.users.insert_many([self.owner,self.super,self.customer,self.stranger])
        await self.db.store_memberships.insert_many([{"user_id":self.owner["_id"],"store_id":self.store["_id"],"role":"owner"},{"user_id":self.stranger["_id"],"store_id":self.other["_id"],"role":"owner"}])
        self.contact = {"_id":ObjectId(),"store_id":self.store["_id"],"customer_id":self.customer["_id"],"name":"Test Customer","active":True}
        await self.db.store_customers.insert_one(self.contact)
        self.app = FastAPI()
        for router in [public.router,admin.router,super_routes.router,store_customers.router]: self.app.include_router(router)
        self.http = AsyncClient(transport=ASGITransport(app=self.app),base_url="http://test")

    async def cleanup(self):
        if hasattr(self,"http"): await self.http.aclose()
        assert self.name.startswith("oat_") and len(self.name)==36
        await self.client.drop_database(self.name)
        self.client.close()
        for item in reversed(getattr(self,"patches",[])): item.stop()

    def auth(self,user):
        return {"Authorization":"Bearer "+core.make_token(str(user["_id"]),"access")}

    async def offer(self,points=25,**kwargs):
        doc={"_id":ObjectId(),"store_id":self.store["_id"],"title":"Welcome offer","kind":"percent","value":10,"active":True,"points_on_claim":points,"eligibility":"all","per_customer_limit":1,**kwargs}
        await self.db.offers.insert_one(doc)
        return doc

    async def claim(self,offer):
        return await self.http.post(f"/api/public/stores/test-store/offers/{offer['_id']}/claim",headers=self.auth(self.customer))

    async def test_concurrent_claims_award_once_and_history_has_customer(self):
        offer=await self.offer()
        results=await asyncio.gather(*[self.claim(offer) for _ in range(4)])
        for response in results: self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(len({r.json()["id"] for r in results}),1)
        self.assertEqual(await self.db.offer_redemptions.count_documents({}),1)
        self.assertEqual(await self.db.loyalty_transactions.count_documents({}),1)
        account=await self.db.loyalty_accounts.find_one({})
        self.assertEqual(account["points"],25)
        self.assertEqual(await self.db.store_customers.count_documents({"customer_id":self.customer["_id"]}),1)
        code=results[0].json()["code"]
        url=f"/api/stores/{self.store['_id']}/offers"
        response=await self.http.post(url+"/redeem",headers=self.auth(self.owner),json={"code":code})
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(response.json()["customer"]["email"],self.customer["email"])
        self.assertNotIn("password_hash",response.json()["customer"])
        self.assertEqual((await self.http.post(url+"/redeem",headers=self.auth(self.owner),json={"code":code})).status_code,404)
        history=await self.http.get(url+"/claims",headers=self.auth(self.owner))
        self.assertEqual(history.status_code,200,history.text)
        row=history.json()["items"][0]
        self.assertEqual((row["title"],row["customer"]["name"],row["points_awarded"],row["balance"],row["status"]),("Welcome offer","Test Customer",25,25,"redeemed"))
        self.assertEqual((await self.db.loyalty_accounts.find_one({}))["points"],25)
        self.assertEqual((await self.http.get(url+"/claims",headers=self.auth(self.stranger))).status_code,403)
        self.assertEqual((await self.http.get(url+"/claims",headers=self.auth(self.customer))).status_code,403)

    async def test_failure_rolls_back_claim_and_points(self):
        offer=await self.offer()
        with patch.object(public,"credit_claim",AsyncMock(side_effect=RuntimeError("test interruption"))):
            with self.assertRaises(RuntimeError): await self.claim(offer)
        self.assertEqual(await self.db.offer_redemptions.count_documents({}),0)
        self.assertEqual(await self.db.loyalty_accounts.count_documents({}),0)
        self.assertEqual((await self.claim(offer)).status_code,200)
        self.assertEqual((await self.db.loyalty_accounts.find_one({}))["points"],25)

    async def test_old_offers_award_zero_and_point_changes_preserve_claim_snapshot(self):
        await self.db.users.update_one({"_id":self.customer["_id"]},{"$set":{"phone":None}})
        old=await self.offer(); await self.db.offers.update_one({"_id":old["_id"]},{"$unset":{"points_on_claim":""}})
        self.assertEqual((await self.claim(old)).json()["points_awarded"],0)
        self.assertEqual(await self.db.loyalty_accounts.count_documents({}),0)
        offer=await self.offer(17)
        self.assertEqual((await self.claim(offer)).json()["points_awarded"],17)
        await self.db.offers.update_one({"_id":offer["_id"]},{"$set":{"points_on_claim":99}})
        self.assertEqual((await self.claim(offer)).json()["points_awarded"],17)
        self.assertEqual((await self.db.loyalty_accounts.find_one({}))["points"],17)

    async def test_global_claim_limit_is_atomic(self):
        offer=await self.offer(max_redemptions=1)
        second={**self.customer,"_id":ObjectId(),"email":"second@example.test"}
        await self.db.users.insert_one(second)
        url=f"/api/public/stores/test-store/offers/{offer['_id']}/claim"
        responses=await asyncio.gather(self.claim(offer),self.http.post(url,headers=self.auth(second)))
        self.assertEqual(sorted(r.status_code for r in responses),[200,409])
        self.assertEqual(await self.db.loyalty_transactions.count_documents({}),1)

    async def test_customer_password_is_scoped_and_invalidates_sessions(self):
        url=f"/api/stores/{self.store['_id']}/customer-contacts/{self.contact['_id']}/password"
        password={"password":"new-secure-pass"}
        self.assertEqual((await self.http.post(url,json=password,headers=self.auth(self.stranger))).status_code,403)
        self.assertEqual((await self.http.post(url,json=password,headers=self.auth(self.customer))).status_code,403)
        self.assertEqual((await self.http.post(url,json={"password":"short"},headers=self.auth(self.owner))).status_code,422)
        await self.db.password_resets.insert_one({"user_id":self.customer["_id"],"used":False})
        response=await self.http.post(url,json=password,headers=self.auth(self.owner))
        self.assertEqual(response.status_code,200,response.text)
        user=await self.db.users.find_one({"_id":self.customer["_id"]})
        self.assertTrue(core.verify_password(password["password"],user["password_hash"]))
        self.assertEqual(user["token_version"],1)
        self.assertEqual(await self.db.password_resets.count_documents({}),0)
        self.assertEqual((await self.http.get('/api/public/stores/test-store/loyalty/me',headers=self.auth(self.customer))).status_code,401)
        audit=await self.db.audit_logs.find_one({"action":"account.password_reset"})
        self.assertNotIn(password["password"],str(audit))

    async def test_password_reset_cannot_target_guest_or_administrator_as_customer(self):
        url=f"/api/stores/{self.store['_id']}/customer-contacts/{self.contact['_id']}/password"
        await self.db.store_customers.update_one({"_id":self.contact["_id"]},{"$set":{"customer_id":self.super["_id"]}})
        self.assertEqual((await self.http.post(url,json={"password":"some-password"},headers=self.auth(self.owner))).status_code,404)
        await self.db.store_customers.update_one({"_id":self.contact["_id"]},{"$unset":{"customer_id":""}})
        self.assertEqual((await self.http.post(url,json={"password":"some-password"},headers=self.auth(self.owner))).status_code,404)

    async def test_super_admin_owner_password_reset(self):
        url=f"/api/super/stores/{self.store['_id']}/owners/{self.owner['_id']}/password"
        self.assertEqual((await self.http.post(url,json={"password":"owner-new-password"},headers=self.auth(self.owner))).status_code,403)
        response=await self.http.post(url,json={"password":"owner-new-password"},headers=self.auth(self.super))
        self.assertEqual(response.status_code,200,response.text)
        owner=await self.db.users.find_one({"_id":self.owner["_id"]})
        self.assertTrue(core.verify_password("owner-new-password",owner["password_hash"]))
        self.assertEqual(owner["token_version"],1)
        self.assertEqual((await self.http.post(f"/api/super/stores/{self.store['_id']}/owners/{self.customer['_id']}/password",json={"password":"some-password"},headers=self.auth(self.super))).status_code,404)

    async def test_offer_configuration_and_existing_balances(self):
        base=f"/api/stores/{self.store['_id']}/offers"
        response=await self.http.post(base,headers=self.auth(self.owner),json={"title":"Claim reward","kind":"percent","value":10,"points_on_claim":40})
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(response.json()["points_on_claim"],40)
        self.assertEqual((await self.http.post(base,headers=self.auth(self.owner),json={"title":"Bad reward","kind":"percent","points_on_claim":-1})).status_code,422)
        await self.db.loyalty_accounts.insert_one({"store_id":self.store["_id"],"customer_id":self.customer["_id"],"points":123,"lifetime_points":150})
        await self.db.loyalty_accounts.insert_one({"store_id":self.other["_id"],"customer_id":self.customer["_id"],"points":999})
        response=await self.http.get(base+"/accounts",headers=self.auth(self.owner))
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(response.json()["total"],1)
        self.assertEqual(response.json()["items"][0]["points"],123)
        self.assertEqual(response.json()["items"][0]["customer"]["email"],self.customer["email"])
        self.assertEqual((await self.http.get(base+"/accounts",headers=self.auth(self.stranger))).status_code,403)
