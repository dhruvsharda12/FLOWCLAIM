import {Router} from "express";
import {z} from "zod";
import Claim from "../claims/claim.model.js";
import pool from "../../config/postgresql.js";
import auth from "../../middleware/authMiddleware.js";
import role from "../../middleware/roleMiddleware.js";
import {enqueueManagerApproval} from "../../integrations/bullmq/queue.js";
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
 const p=z.object({action:z.enum(["APPROVE","REJECT"]),reason:z.string().trim().min(5).max(1000)}).safeParse(req.body);
 if(!p.success)return res.status(400).json({message:"Decision and reason (5–1000 characters) required"});
 const filter={claimId:req.params.id,employeeId:{$in:await employees(req.user.employeeId)},status:{$in:p.data.action==="APPROVE"?["NEEDS_REVIEW"]:["NEEDS_REVIEW","POSSIBLE_DUPLICATE"]}};
 const decision={...p.data,actor:req.user.employeeId,at:new Date()};
 let c=await Claim.findOneAndUpdate({...filter,managerDecision:{$exists:false}},{$set:{managerDecision:decision}},{new:true});
 if(!c)c=await Claim.findOne({...filter,"managerDecision.actor":decision.actor,"managerDecision.action":decision.action,"managerDecision.reason":decision.reason});
 if(!c)return res.status(409).json({message:"Claim unavailable, already decided, or cannot be approved"});
 try{await enqueueManagerApproval({claimId:c.claimId,managerId:decision.actor,action:decision.action,reason:decision.reason});}
 catch{return res.status(503).json({message:"Decision saved; retry the same request to dispatch"});}
 return res.status(202).json({message:"Review decision queued",claim:c});
});
export default router;
