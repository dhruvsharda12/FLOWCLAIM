import test from "node:test";
import assert from "node:assert/strict";
import { buildUserListQuery } from "../../src/modules/admin/user-list.js";
test("admin list defaults include all account states",()=>{assert.deepEqual(buildUserListQuery({}),{page:1,pageSize:20,params:[],where:""});});
test("admin list can locate an inactive registration by email",()=>{const q=buildUserListQuery({search:"  NEW@EXAMPLE.COM ",state:"inactive",role:"employee"});assert.deepEqual(q.params,["new@example.com",false,"employee"]);assert.match(q.where,/is_active=\$2 AND role=\$3/);});
test("admin search remains parameterized and pagination is bounded",()=>{const injection="' OR 1=1 --";const q=buildUserListQuery({search:injection,page:-2,pageSize:1000,role:"fake"});assert.equal(q.params[0],injection.toLowerCase());assert.ok(!q.where.includes(injection));assert.equal(q.page,1);assert.equal(q.pageSize,100);});
test("active filter and empty search",()=>{const q=buildUserListQuery({search:" ",state:"active"});assert.deepEqual(q.params,[true]);assert.equal(q.where," WHERE is_active=$1");});
