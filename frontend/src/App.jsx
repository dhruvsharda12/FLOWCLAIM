import React from "react";
import {BrowserRouter,Routes,Route,Navigate} from "react-router-dom";
import {AuthProvider,useAuth} from "./context/AuthContext";
import Login from "./components/Login";
import Register from "./components/Register";
import ForgotPassword from "./components/ForgotPassword";
import ResetPassword from "./components/ResetPassword";
import Dashboard from "./components/dashboard/Dashboard";
import FinanceDashboard from "./pages/FinanceDashboard/index.jsx";
import AdminDashboard from "./pages/AdminDashboard/index.jsx";
export const homeFor=role=>({employee:"/dashboard",manager:"/manager",finance_manager:"/finance",admin:"/admin"}[role]||"/");
function Protected({roles,children}){
 const {user,loading,error,refresh,logout}=useAuth();
 if(loading)return <div className="fc-session">Verifying your session…</div>;
 if(error)return <div className="fc-session"><p role="alert">{error}</p><button onClick={refresh}>Retry</button><button onClick={logout}>Sign out</button></div>;
 if(!user)return <Navigate to="/" replace/>;
 if(!roles.includes(user.role))return <Navigate to={homeFor(user.role)} replace/>;
 return children;
}
export default function App(){return <AuthProvider><BrowserRouter><Routes>
 <Route path="/" element={<Login/>}/><Route path="/register" element={<Register/>}/><Route path="/forgot-password" element={<ForgotPassword/>}/><Route path="/reset-password/:token" element={<ResetPassword/>}/>
 <Route path="/dashboard" element={<Protected roles={["employee"]}><Dashboard/></Protected>}/>
 <Route path="/claims" element={<Protected roles={["employee"]}><Dashboard/></Protected>}/>
 <Route path="/manager" element={<Protected roles={["manager"]}><Dashboard/></Protected>}/>
 <Route path="/finance/*" element={<Protected roles={["finance_manager"]}><FinanceDashboard/></Protected>}/>
 <Route path="/admin/*" element={<Protected roles={["admin"]}><AdminDashboard/></Protected>}/>
 <Route path="*" element={<Navigate to="/" replace/>}/>
 </Routes></BrowserRouter></AuthProvider>;}
