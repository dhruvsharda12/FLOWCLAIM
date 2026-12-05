import { NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/useAuth.js";
import { homeFor, workspaces } from "../../context/workspaces.js";
import { ShieldCheck, LogOut } from "lucide-react";
import "./Navbar.css";
export default function Navbar() {
  const {
    user,
    role,
    logout
  } = useAuth(),
    navigate = useNavigate();
  const home = homeFor(role),
    label = workspaces[role]?.label || "Workspace";
  return <header className="fc-work-nav">
    <NavLink className="fc-work-brand" to={home}>
      <span className="fc-brand-mark">
        <ShieldCheck size={22} />
      </span>
      <span>FlowClaim<small>EXPENSE ASSURANCE</small></span>
    </NavLink>
    <nav>
      <NavLink to={home}>
        {label}
      </NavLink>
      {role === "manager" && <NavLink to="/manager/model">Model assurance</NavLink>}
    </nav>
    <div className="fc-work-account">
      <span className="fc-avatar">
        {user?.name?.slice(0, 1)?.toUpperCase() || "U"}
      </span>
      <div>
        <strong>
          {user?.name}
        </strong>
        <small>
          {role?.replaceAll("_", " ")}
        </small>
      </div>
      <button className="fc-btn fc-btn-secondary" aria-label="Sign out" title="Sign out" onClick={() => {
        logout();
        navigate("/");
      }}>
        <LogOut size={16} />
        <span>Sign out</span>
      </button>
    </div>
  </header>;
}
