import {test} from "node:test";
import assert from "node:assert/strict";
import {createClaimSchema} from "../../src/modules/claims/claim.validator.js";
const base={category:"Food",expenseDate:"2026-11-30",amount:10.25,currency:"INR",description:"Team lunch",receiptKey:"1f51f3aa-38c7-4e5f-960e-e4891ab1d70f"};
test("valid claim input",()=>assert.equal(createClaimSchema.safeParse(base).success,true));
test("reject fractional paise, negative money, invalid dates, invalid currency and arbitrary receipt URL",()=>{
 for(const changes of [{amount:1.001},{amount:-5},{expenseDate:"2026-02-30"},{currency:"USD"},{receiptKey:"https://example.com/receipt"}])assert.equal(createClaimSchema.safeParse({...base,...changes}).success,false);
});
