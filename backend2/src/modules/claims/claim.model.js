import mongoose from "mongoose";
import { CLAIM_STATUS } from "../../constants/claimStatus.js";

const claimSchema = new mongoose.Schema(
  {
    claimId: {
      type: String,
      required: true,
      unique: true
    },
    employeeId: {
      type: String,
      required: true,
      index: true
    },
    category: {
      type: String,
      enum: ["Travel", "Food", "Accommodation", "Fuel", "Office Supplies", "Other"],
      required: true
    },
    expenseDate: {
      type: Date,
      required: true
    },
    amount: {
      type: Number,
      required: true,
      min: 0
    },
    currency: {
      type: String,
      default: "INR"
    },
    description: {
      type: String,
      trim: true,
      default: ""
    },
    status: {
      type: String,
      enum: Object.values(CLAIM_STATUS),
      default: CLAIM_STATUS.DRAFT
    },
    amountMinor: { type: Number, required: true, min: 1 },
    receiptKey: { type: String, required: true },
    stageResults: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
    transitions: { type: [mongoose.Schema.Types.Mixed], default: [] },
    failures: { type: [mongoose.Schema.Types.Mixed], default: [] },
    revision: { type: Number, default: 0 },
    semanticKey: { type: String, unique: true, sparse: true },
    duplicateClearance: { type: mongoose.Schema.Types.Mixed },
    receiptMismatchOverride: { type: mongoose.Schema.Types.Mixed },
    exactHash: { type: String, unique: true, sparse: true },
    managerDecision: { type: mongoose.Schema.Types.Mixed },
    ledgerTxId: { type: String, default: null },
    policyViolations: {
      type: [String],
      default: []
    }
  },
  {
    timestamps: true
  }
);

const Claim = mongoose.model("Claim", claimSchema);

export default Claim;
