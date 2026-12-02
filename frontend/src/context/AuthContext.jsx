import { useCallback, useEffect, useState } from "react";
import { authApi, tokenStorage, userStorage } from "../services/api.js";
import { AuthContext } from "./useAuth.js";
// Share the signed-in user and session actions with the app.
export function AuthProvider({
  children
}) {
  const [user, setUser] = useState(null),
    [loading, setLoading] = useState(Boolean(tokenStorage.get())),
    [error, setError] = useState("");
  // Verify the saved token with the API before showing a workspace.
  const refresh = useCallback(() => {
    const token = tokenStorage.get();
    return authApi.getProfile().then(r => {
      if (token !== tokenStorage.get()) return;
      userStorage.set(r.user);
      setUser(userStorage.get());
      setError("");
    }).catch(e => {
      if (token !== tokenStorage.get()) return;
      if (e.status === 401 || e.status === 403) {
        authApi.logout();
        setUser(null);
        setError("");
      } else setError("Cannot verify session: " + e.message);
    }).finally(() => {
      if (token === tokenStorage.get() || !tokenStorage.get()) setLoading(false);
    });
  }, []);
  useEffect(() => {
    if (tokenStorage.get()) void refresh();
  }, [refresh]);
  // Update the shared session after the API accepts the sign-in.
  const login = async (email, password) => {
    const r = await authApi.login({
      email,
      password
    });
    setUser(userStorage.get());
    setLoading(false);
    setError("");
    return r;
  };
  // Clear the saved session and return to a signed-out state.
  const logout = () => {
    authApi.logout();
    setUser(null);
    setLoading(false);
    setError("");
  };
  return <AuthContext.Provider value={{
    user,
    role: user?.role,
    token: tokenStorage.get(),
    isAuthenticated: !!user,
    loading,
    error,
    refresh,
    login,
    logout,
    register: authApi.register,
    forgotPassword: authApi.forgotPassword,
    resetPassword: authApi.resetPassword
  }}>
    {children}
  </AuthContext.Provider>;
}
