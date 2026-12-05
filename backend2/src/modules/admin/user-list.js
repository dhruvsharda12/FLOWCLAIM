// Closed filters and parameterized literal substring matching. Never interpolate user input.
export function buildUserListQuery(query={}){
  const page=Math.max(1,Math.min(100000,Math.floor(Number(query.page)||1)));
  const pageSize=Math.max(1,Math.min(100,Math.floor(Number(query.pageSize)||20)));
  const search=typeof query.search==="string"?query.search.trim().slice(0,255).toLowerCase():"";
  const state=typeof query.state==="string"?query.state:"all";
  const role=["employee","manager","finance_manager","admin"].includes(query.role)?query.role:null;
  const parts=[],params=[];
  if(search){
    params.push(search);
    const n="$"+params.length;
    parts.push("(strpos(lower(email),"+n+")>0 OR strpos(lower(full_name),"+n+")>0 OR strpos(lower(employee_id),"+n+")>0)");
  }
  if(state==="inactive"||state==="active"){params.push(state==="active");parts.push("is_active=$"+params.length);}
  if(role){params.push(role);parts.push("role=$"+params.length);}
  return {page,pageSize,params,where:parts.length?" WHERE "+parts.join(" AND "):""};
}
