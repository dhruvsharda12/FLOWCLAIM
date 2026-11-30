import { Router } from "express";
import { timingSafeEqual, createHash } from "node:crypto";
import { normalizeMerchant } from "../../../packages/fraud-engine/src/index.js";
import Claim from "../modules/claims/claim.model.js";
import { getReceipt } from "../integrations/s3/storage.js";
import { getActivePolicy } from "../modules/policies/policy.service.js";
import pool from "../config/postgresql.js";
const router=Router();
router.use((req,res,next)=>{
 const expected=process.env.INTERNAL_API_TOKEN;
 const supplied=req.get("authorization")||"";
 if(!expected||expected.length<32) return res.status(503).json({message:"Internal service not configured"});
 const a=Buffer.from(supplied),b=Buffer.from("Bearer "+expected);
 if(a.length!==b.length||!timingSafeEqual(a,b)) return res.status(401).json({message:"Unauthorized"});
 next();
});
const edges={QUEUED:["SCREENING"],SCREENING:["PARSING","POSSIBLE_DUPLICATE"],PARSING:["POLICY_CHECK","NEEDS_CORRECTION","POSSIBLE_DUPLICATE"],POLICY_CHECK:["ANOMALY_CHECK","REJECTED","NEEDS_CORRECTION"],ANOMALY_CHECK:["FINANCIAL_CHECK","NEEDS_REVIEW"],NEEDS_REVIEW:["FINANCIAL_CHECK","REJECTED"],POSSIBLE_DUPLICATE:["REJECTED","QUEUED"],FINANCIAL_CHECK:["APPROVED","REJECTED"]};
const stages=new Set(["fraud","extraction","policy","anomaly","audit","financial","decision","summary"]);
router.get("/claims/:id/context",async(req,res)=>{
 const c=await Claim.findOne({claimId:req.params.id}).lean();
 if(!c) return res.status(404).json({message:"Claim not found"});
 return res.json({claimId:c.claimId,status:c.status,revision:c.revision||0,employeeId:c.employeeId,employeeRole:"employee",category:c.category,claimedAmountMinor:c.amountMinor,currency:c.currency,businessPurpose:c.description,expenseDate:c.expenseDate,receipt:{objectKey:c.receiptKey},stageResults:c.stageResults||{},managerDecision:c.managerDecision,duplicateClearance:c.duplicateClearance});
});
router.get("/receipts/:key",async(req,res)=>{
 const receipt=await getReceipt(req.params.key);
 if(!receipt) return res.status(404).json({message:"Receipt not found"});
 res.set("Cache-Control","no-store");
 res.type(receipt.contentType).send(Buffer.from(receipt.bytes));
});
router.post("/claims/:id/reserve-fingerprint",async(req,res)=>{
 const {sha256,revision}=req.body;
 if(typeof sha256!=="string"||!/^[a-f0-9]{64}$/.test(sha256)) return res.status(400).json({message:"Invalid fingerprint"});
 try {
  const c=await Claim.findOneAndUpdate({claimId:req.params.id,status:"SCREENING",revision,$or:[{exactHash:{$exists:false}},{exactHash:sha256}]},{$set:{exactHash:sha256}},{new:true});
  if(!c) return res.status(409).json({message:"Invalid reservation state"});
  return res.json({reserved:true});
 }catch(e){
  if(e.code!==11000) throw e;
  const prior=await Claim.findOne({exactHash:sha256}).select("claimId").lean();
  return res.json({reserved:false,matchedClaimId:prior?.claimId||null});
 }
});
router.post("/claims/:id/reserve-semantic",async(req,res)=>{
 const c=await Claim.findOne({claimId:req.params.id,revision:req.body.revision,status:"PARSING"}).lean();
 const data=c?.stageResults?.extraction?.data;
 if(!data)return res.status(409).json({message:"Validated extraction required"});
 const merchant=normalizeMerchant(data.merchant);
 if(!merchant)return res.status(400).json({message:"Merchant identity unavailable"});
 const key=createHash("sha256").update(JSON.stringify([merchant,data.transactionDate,data.currency,data.totalMinor])).digest("hex");
 try{
  const reserved=await Claim.findOneAndUpdate({claimId:c.claimId,status:"PARSING",revision:c.revision},{$set:{semanticKey:key}},{new:true});
  if(!reserved)return res.status(409).json({message:"Claim changed"});
  return res.json({reserved:true});
 }catch(e){
  if(e.code!==11000)throw e;
  const prior=await Claim.findOne({semanticKey:key}).select("claimId").lean();
  return res.json({reserved:false,matchedClaimId:prior?.claimId||null});
 }
});
router.post("/claims/:id/transitions",async(req,res)=>{
 const {from,to,transitionKey,reason,actor="SYSTEM",revision}=req.body;
 if(!edges[from]?.includes(to)||typeof transitionKey!=="string"||transitionKey.length>250) return res.status(400).json({message:"Illegal transition"});
 const filter={claimId:req.params.id,status:from,...(revision===undefined?{}:{revision}),"transitions.transitionKey":{$ne:transitionKey}};
 const set={status:to};
 if(to==="APPROVED"){
  const c=await Claim.findOne({claimId:req.params.id}).lean();
  if(!c) return res.sendStatus(404);
  const {rows}=await pool.query("SELECT entry_id FROM ledger_entries WHERE claim_id=$1 AND employee_id=$2 AND amount_minor=$3 AND idempotency_key=$4",[c.claimId,c.employeeId,c.amountMinor,"claim:"+c.claimId+":commit"]);
  if(!rows.length) return res.status(409).json({message:"No committed ledger entry"});
  set.ledgerTxId=rows[0].entry_id;
 }
 const updated=await Claim.findOneAndUpdate(filter,{$set:set,$push:{transitions:{from,to,transitionKey,reason,actor,timestamp:new Date()}}},{new:true,runValidators:true});
 if(updated) return res.json({status:updated.status});
 const current=await Claim.findOne({claimId:req.params.id,"transitions.transitionKey":transitionKey}).lean();
 if(current?.status===to) return res.json({status:to});
 return res.status(409).json({message:"Claim changed or transition already superseded"});
});
router.put("/claims/:id/stages/:stage",async(req,res)=>{
 if(!stages.has(req.params.stage)) return res.status(400).json({message:"Unknown stage"});
 const revision=req.query.revision===undefined?undefined:Number(req.query.revision);
 const result=await Claim.updateOne({claimId:req.params.id,...(revision===undefined?{}:{revision}),status:{$nin:["DRAFT","PAID","REJECTED","APPROVED"]}},{$set:{["stageResults."+req.params.stage]:req.body}});
 if(!result.matchedCount) return res.status(409).json({message:"Claim unavailable for stage updates"});
 return res.json({success:true});
});
router.post("/claims/:id/failures",async(req,res)=>{
 const {stage,code,message,attempt}=req.body;
 const failure={stage,code,message:String(message||"").slice(0,500),attempt,timestamp:new Date()};
 await Claim.updateOne({claimId:req.params.id},{$push:{failures:{$each:[failure],$slice:-30}}});
 return res.json({success:true});
});
router.get("/claims/:id/extraction",async(req,res)=>{
 const c=await Claim.findOne({claimId:req.params.id}).lean();
 if(!c?.stageResults?.extraction?.ok) return res.sendStatus(404);
 return res.json(c.stageResults.extraction.data);
});
router.get("/policies/active",async(_req,res)=>res.json(await getActivePolicy()));
router.get("/history/approved",async(req,res)=>{
 const filter={status:{$in:["APPROVED","PAID"]},ledgerTxId:{$type:"string"}};
 if(typeof req.query.category==="string"&&req.query.category) filter.category=req.query.category;
 const claims=await Claim.find(filter).sort({createdAt:-1}).limit(Math.min(100,Math.max(1,Number(req.query.limit)||100))).lean();
 return res.json(claims.filter(c=>c.stageResults?.extraction?.ok).map(c=>({expenseId:c.claimId,claimId:c.claimId,employeeId:c.employeeId,category:c.category,amountMinor:c.amountMinor,transactionDate:c.stageResults.extraction.data.transactionDate})));
});
router.get("/claims",async(req,res)=>{
 const claims=await Claim.find({status:"FINANCIAL_CHECK",updatedAt:{$lt:new Date(req.query.updatedBefore||Date.now())}}).select("claimId").limit(500).lean();
 return res.json({claimIds:claims.map(c=>c.claimId)});
});
export default router;
