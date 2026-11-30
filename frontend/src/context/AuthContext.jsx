import {useCallback,useEffect,useState} from "react";
import {authApi,tokenStorage,userStorage} from "../services/api.js";
import {AuthContext} from "./useAuth.js";
export function AuthProvider({children}){
 const [user,setUser]=useState(null),[loading,setLoading]=useState(Boolean(tokenStorage.get())),[error,setError]=useState("");
 const refresh=useCallback(()=>{
  const token=tokenStorage.get();
  return authApi.getProfile().then(r=>{
   if(token!==tokenStorage.get())return;
   userStorage.set(r.user);
   setUser(userStorage.get());
   setError("");
  }).catch(e=>{
   if(token!==tokenStorage.get())return;
   if(e.status===401||e.status===403){authApi.logout();setUser(null);setError("");}
   else setError("Cannot verify session: "+e.message);
  }).finally(()=>{if(token===tokenStorage.get()||!tokenStorage.get())setLoading(false);});
 },[]);
 useEffect(()=>{if(tokenStorage.get())void refresh();},[refresh]);
 const login=async(email,password)=>{const r=await authApi.login({email,password});setUser(userStorage.get());setLoading(false);setError("");return r;};
 const logout=()=>{authApi.logout();setUser(null);setLoading(false);setError("");};
 return <AuthContext.Provider value={{user,role:user?.role,token:tokenStorage.get(),isAuthenticated:!!user,loading,error,refresh,login,logout,register:authApi.register,forgotPassword:authApi.forgotPassword,resetPassword:authApi.resetPassword}}>{children}</AuthContext.Provider>;
}
