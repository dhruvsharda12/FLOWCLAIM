import { randomUUID } from "node:crypto";
import Claim from "./claim.model.js";
import { createClaimSchema } from "./claim.validator.js";
import { findOwnedReceipt } from "../../integrations/s3/storage.js";
import { enqueueClaim } from "../../integrations/bullmq/queue.js";
import pool from "../../config/postgresql.js";

const budgetRejection = {
  status: "REJECTED",
  ledgerTxId: null,
  managerDecision: { $exists: false },
  "stageResults.financial.status": { $in: ["NO_BUDGET", "INSUFFICIENT_BUDGET"] },
};

export async function createClaim(req,res) {
  if(req.user.role !== "employee") return res.status(403).json({message:"Employee role required"});
  const parsed = createClaimSchema.safeParse(req.body);
  if(!parsed.success) return res.status(400).json({message:"Invalid claim",errors:parsed.error.issues.map(i=>i.message)});
  const data = parsed.data;
  if(!await findOwnedReceipt(data.receiptKey,req.user.employeeId)) return res.status(404).json({message:"Receipt not found"});
  const claim = await Claim.create({...data,claimId:randomUUID(),employeeId:req.user.employeeId,amountMinor:Math.round(data.amount*100),status:"DRAFT"});
  return res.status(201).json({success:true,claim});
}
export async function getMyClaims(req,res) {
  return res.json({success:true,claims:await Claim.find({employeeId:req.user.employeeId}).sort({createdAt:-1}).lean()});
}
export async function getClaimById(req,res) {
  const claim = await Claim.findOne({claimId:req.params.id,employeeId:req.user.employeeId}).lean();
  if(!claim) return res.status(404).json({message:"Claim not found"});
  return res.json({success:true,claim});
}
export async function submitClaim(req,res) {
  if(req.user.role !== "employee") return res.status(403).json({message:"Employee role required"});
  const filter={claimId:req.params.id,employeeId:req.user.employeeId};
  let claim=await Claim.findOneAndUpdate({...filter,status:"DRAFT"},{$set:{status:"QUEUED"},$push:{transitions:{from:"DRAFT",to:"QUEUED",actor:req.user.employeeId,timestamp:new Date()}}},{new:true});
  if(!claim) claim=await Claim.findOne({...filter,status:"QUEUED"});
  if(!claim) {
    const rejected=await Claim.findOne({...filter,...budgetRejection}).lean();
    if(rejected) {
      const period=rejected.expenseDate.toISOString().slice(0,7);
      const {rows}=await pool.query(`SELECT limit_minor-spent_minor AS remaining FROM budgets
        WHERE employee_id=$1 AND period=$2`,[rejected.employeeId,period]);
      if(!rows.length||Number(rows[0].remaining)<rejected.amountMinor) {
        return res.status(409).json({message:`A sufficient budget for expense month ${period} is required before retrying.`});
      }
      const revision=rejected.revision||0;
      const clearance=rejected.duplicateClearance;
      claim=await Claim.findOneAndUpdate({...filter,...budgetRejection,
        revision:rejected.revision===undefined?{$exists:false}:revision},{
        $set:{status:"QUEUED",stageResults:{},...(clearance?.revision===revision?{duplicateClearance:{...clearance,revision:revision+1}}:{})},
        $inc:{revision:1},
        $push:{transitions:{from:"REJECTED",to:"QUEUED",actor:req.user.employeeId,timestamp:new Date(),reason:"Employee retried after budget allocation"}},
      },{returnDocument:"after"});
      if(!claim) claim=await Claim.findOne({...filter,status:"QUEUED"});
    }
  }
  if(!claim) return res.status(409).json({message:"Claim does not exist or cannot be submitted"});
  try { await enqueueClaim(claim.claimId,claim.revision||0); }
  catch { return res.status(503).json({message:"Claim saved; queue unavailable. Retry submission.",claimId:claim.claimId}); }
  return res.status(202).json({success:true,message:"Queued for verification",claim});
}

export async function correctClaim(req,res){
 if(req.user.role!=="employee")return res.status(403).json({message:"Employee role required"});
 const p=createClaimSchema.safeParse(req.body);
 if(!p.success)return res.status(400).json({message:"Invalid correction",errors:p.error.issues.map(x=>x.message)});
 if(!await findOwnedReceipt(p.data.receiptKey,req.user.employeeId))return res.status(404).json({message:"Receipt not found"});
 const existing=await Claim.findOne({claimId:req.params.id,employeeId:req.user.employeeId,status:"NEEDS_CORRECTION",ledgerTxId:null}).lean();
 if(!existing)return res.status(409).json({message:"Claim not eligible for correction"});
 const update={$set:{...p.data,amountMinor:Math.round(p.data.amount*100),status:"DRAFT",stageResults:{},policyViolations:[]},$inc:{revision:1},$push:{transitions:{from:"NEEDS_CORRECTION",to:"DRAFT",actor:req.user.employeeId,timestamp:new Date(),reason:"Employee corrected claim"}}};
 update.$unset={semanticKey:1,duplicateClearance:1};
 if(existing.receiptKey!==p.data.receiptKey)update.$unset.exactHash=1;
 const claim=await Claim.findOneAndUpdate({claimId:existing.claimId,status:"NEEDS_CORRECTION",employeeId:req.user.employeeId},update,{new:true,runValidators:true});
 if(!claim)return res.status(409).json({message:"Claim changed"});
 return res.json({success:true,claim});
}
