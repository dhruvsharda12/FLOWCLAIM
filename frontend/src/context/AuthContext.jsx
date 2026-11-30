import React,{createContext,useContext,useEffect,useState} from "react";
import {authApi,tokenStorage,userStorage} from "../services/api.js";
const AuthContext=createContext(null);
export function AuthProvider({children}){
 const [user,setUser]=useState(null),[loading,setLoading]=useState(Boolean(tokenStorage.get())),[error,setError]=useState("");
 const refresh=async()=>{if(!tokenStorage.get()){setLoading(false);return;}try{const r=await authApi.getProfile();userStorage.set(r.user);setUser(userStorage.get());setError("");}catch(e){if(e.status===401||e.status===403){authApi.logout();setUser(null);}else setError("Cannot verify session: "+e.message);}finally{setLoading(false);}};
 useEffect(()=>{refresh();},[]);
 const login=async(email,password)=>{const r=await authApi.login({email,password});setUser(userStorage.get());setError("");return r;};
 const logout=()=>{authApi.logout();setUser(null);setError("");};
 return <AuthContext.Provider value={{user,role:user?.role,token:tokenStorage.get(),isAuthenticated:!!user,loading,error,refresh,login,logout,register:authApi.register,forgotPassword:authApi.forgotPassword,resetPassword:authApi.resetPassword}}>{children}</AuthContext.Provider>;
}
export const useAuth=()=>useContext(AuthContext);
export default AuthContext;
