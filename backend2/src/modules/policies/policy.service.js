import { validatePolicy } from "../../../../packages/policy-engine/src/index.js";
const rule=(ruleId,code,description,severity,condition)=>({ruleId,code,description,severity,dependsOn:[],condition});
export const activePolicy=Object.freeze({
 policyId:"corporate-default",version:1,name:"Default expense policy",status:"ACTIVE",rules:[
 rule("amount","AMOUNT_MISMATCH","Claim must match receipt total","BLOCKING",{field:"derived.claimedMatchesReceipt",op:"eq",value:true}),
 rule("currency","CURRENCY_MISMATCH","INR receipts only","BLOCKING",{field:"receipt.currency",op:"eq",value:"INR"}),
 rule("age","RECEIPT_TOO_OLD","Receipt must be within 90 days","BLOCKING",{all:[{field:"derived.receiptAgeDays",op:"gte",value:0},{field:"derived.receiptAgeDays",op:"lte",value:90}]}),
 rule("meal","MEAL_CLAIM_LIMIT","Food claim exceeds per-claim limit of INR 2500","REVIEW",{any:[{field:"claim.category",op:"neq",value:"Food"},{field:"claim.claimedAmountMinor",op:"lte",value:250000}]}),
 rule("high","HIGH_VALUE","Claim exceeds automatic review threshold","REVIEW",{field:"claim.claimedAmountMinor",op:"lte",value:1500000})
 ]});
const validation=validatePolicy(activePolicy);
if(!validation.ok) throw new Error("Invalid default policy: "+JSON.stringify(validation.errors));
