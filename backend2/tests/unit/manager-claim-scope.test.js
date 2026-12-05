import test from "node:test";
import assert from "node:assert/strict";
import { managerClaimFilter } from "../../src/modules/managers/claim-scope.js";
test("all manager claims remain assigned and exclude drafts",()=>{assert.deepEqual(managerClaimFilter(["E1"],"all"),{employeeId:{$in:["E1"]},status:{$ne:"DRAFT"}});});
test("no assigned employees means empty scope, never global access",()=>{assert.deepEqual(managerClaimFilter([],"all").employeeId,{$in:[]});});
test("default and invalid scopes remain review-only",()=>{for(const s of [undefined,"review","invalid"])assert.deepEqual(managerClaimFilter(["E1"],s).status,{$in:["NEEDS_REVIEW","POSSIBLE_DUPLICATE","NEEDS_CORRECTION"]});});
