import {Router} from "express";
import {z} from "zod";
import pool from "../../config/postgresql.js";
import auth from "../../middleware/authMiddleware.js";
import role from "../../middleware/roleMiddleware.js";
import {createLedger} from "../../../../packages/ledger/src/index.js";
const router=Router(),ledger=createLedger({pool});
router.use(auth,role("finance_manager"));
const pagination=q=>({page:Math.max(1,Math.min(100000,Math.floor(Number(q.page)||1))),pageSize:Math.max(1,Math.min(100,Math.floor(Number(q.pageSize)||20)))});
router.get("/budgets",async(req,res)=>res.json(await ledger.listBudgets({...pagination(req.query),employeeId:typeof req.query.employeeId==="string"?req.query.employeeId:undefined,period:typeof req.query.period==="string"?req.query.period:undefined})));
router.get("/ledger",async(req,res)=>res.json(await ledger.listLedgerEntries({...pagination(req.query),claimId:typeof req.query.claimId==="string"?req.query.claimId:undefined,employeeId:typeof req.query.employeeId==="string"?req.query.employeeId:undefined})));
router.get("/audit",async(req,res)=>res.json(await ledger.listAudit({...pagination(req.query),claimId:typeof req.query.claimId==="string"?req.query.claimId:undefined})));
router.post("/budgets",async(req,res)=>{
 const p=z.object({employeeId:z.string().trim().min(1).max(64),period:z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),limitMinor:z.number().int().min(0).max(10000000000)}).safeParse(req.body);
 if(!p.success)return res.status(400).json({message:"Invalid budget"});
 const employee=await pool.query("SELECT 1 FROM users WHERE employee_id=$1 AND role='employee' AND is_active=true",[p.data.employeeId]);
 if(!employee.rowCount)return res.status(404).json({message:"Active employee not found"});
 try{return res.status(201).json(await ledger.upsertBudget({...p.data,actor:req.user.employeeId}));}
 catch(e){if(e.message.startsWith("Cannot update budget"))return res.status(409).json({message:"Budget cannot be less than committed spending"});throw e;}
});
export default router;
