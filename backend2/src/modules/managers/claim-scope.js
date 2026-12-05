// Preserve assignment-based access. Drafts are not yet submitted to a manager.
export function managerClaimFilter(ids,scope="review"){
  return {employeeId:{$in:ids},status:scope==="all"?{$ne:"DRAFT"}:{$in:["NEEDS_REVIEW","POSSIBLE_DUPLICATE","NEEDS_CORRECTION"]}};
}
