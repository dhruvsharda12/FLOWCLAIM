import {Router} from "express";
import {z} from "zod";
import Claim from "../claims/claim.model.js";
import pool from "../../config/postgresql.js";
import auth from "../../middleware/authMiddleware.js";
import role from "../../middleware/roleMiddleware.js";
import {enqueueManagerApproval,enqueueClaim} from "../../integrations/bullmq/queue.js";
const router=Router();
router.use(auth,role("manager"));
async function employees(managerId){
 const {rows}=await pool.query("SELECT employee_id FROM users WHERE manager_employee_id=$1 AND is_active=true AND role='employee'",[managerId]);
 return rows.map(r=>r.employee_id);
}
router.get("/claims",async(req,res)=>{
 const ids=await employees(req.user.employeeId);
 const claims=await Claim.find({employeeId:{$in:ids},status:{$in:["NEEDS_REVIEW","POSSIBLE_DUPLICATE"]}}).sort({updatedAt:-1}).limit(200).lean();
 res.json({claims});
});
router.post("/claims/:id/decision",async(req,res)=>{
 const p=z.object({action:z.enum(["APPROVE","REJECT","CLEAR_DUPLICATE"]),reason:z.string().trim().min(5).max(1000)}).safeParse(req.body);
 if(!p.success)return res.status(400).json({message:"Decision and reason (5–1000 characters) required"});
 const assigned=await employees(req.user.employeeId);
 if(p.data.action==="CLEAR_DUPLICATE"){
  const c=await Claim.findOne({claimId:req.params.id,employeeId:{$in:assigned},status:"POSSIBLE_DUPLICATE","stageResults.fraud.verification.verdict":"NEEDS_REVIEW",managerDecision:{$exists:false}}).lean();
  if(!c)return res.status(409).json({message:"Only suspected duplicates may be cleared"});
  const matchedClaimId=c.stageResults.fraud.verification.matchedClaimId;
  if(!matchedClaimId)return res.status(409).json({message:"No matching claim is available to clear"});
  const prior=c.duplicateClearance?.revision===(c.revision||0)?c.duplicateClearance:null;
  const matchedClaimIds=[...new Set([...(prior?.matchedClaimIds||[prior?.matchedClaimId].filter(Boolean)),matchedClaimId])];
  const clearance={actor:req.user.employeeId,reason:p.data.reason,at:new Date(),revision:(c.revision||0)+1,matchedClaimId,matchedClaimIds};
  const updated=await Claim.findOneAndUpdate({claimId:c.claimId,status:"POSSIBLE_DUPLICATE",revision:c.revision,managerDecision:{$exists:false}},{$set:{status:"QUEUED",stageResults:{},duplicateClearance:clearance},$inc:{revision:1},$push:{transitions:{from:"POSSIBLE_DUPLICATE",to:"QUEUED",reason:p.data.reason,actor:req.user.employeeId,timestamp:new Date()}}},{new:true});
  if(!updated)return res.status(409).json({message:"Claim changed"});
  try{await enqueueClaim(updated.claimId,updated.revision);}catch{return res.status(503).json({message:"Clearance saved; queue recovery will dispatch it"});}
  return res.status(202).json({message:"Duplicate suspicion cleared; verification restarted",claim:updated});
 }
 const filter={claimId:req.params.id,employeeId:{$in:assigned},status:{$in:p.data.action==="APPROVE"?["NEEDS_REVIEW"]:["NEEDS_REVIEW","POSSIBLE_DUPLICATE"]}};
 const decision={...p.data,actor:req.user.employeeId,at:new Date()};
 let c=await Claim.findOneAndUpdate({...filter,managerDecision:{$exists:false}},{$set:{managerDecision:decision}},{new:true});
 if(!c)c=await Claim.findOne({...filter,"managerDecision.actor":decision.actor,"managerDecision.action":decision.action,"managerDecision.reason":decision.reason});
 if(!c)return res.status(409).json({message:"Claim unavailable, already decided, or cannot be approved"});
 try{await enqueueManagerApproval({claimId:c.claimId,managerId:decision.actor,action:decision.action,reason:decision.reason});}
 catch{return res.status(503).json({message:"Decision saved; retry the same request to dispatch"});}
 return res.status(202).json({message:"Review decision queued",claim:c});
});
export default router;
