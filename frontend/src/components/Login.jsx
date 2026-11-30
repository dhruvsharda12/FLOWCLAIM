import { useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/useAuth.js';
import { homeFor } from '../context/workspaces.js';
import { Sparkles, Eye, EyeOff, Lock, Mail, ArrowRight } from 'lucide-react';
import './Login.css';

export default function Login() {
  const navigate = useNavigate();
  const location=useLocation();
  const { login } = useAuth();

  const [formData, setFormData] = useState({
    email: '',
    password: '',
  });

  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [showNotice, setShowNotice] = useState(true);
  const [loading, setLoading] = useState(false);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }));
  };


  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setShowNotice(false);

    if (!formData.email.trim() || !formData.password) {
      setError('Please enter your email and password.');
      return;
    }

    try {
      setLoading(true);
      const data = await login(formData.email, formData.password);
      navigate(location.state?.requestedPath || homeFor(data?.user?.role), { replace: true });
    } catch (err) {
      if (err.status === 429 && err.retryAfter) {
        const minutes = Math.ceil(err.retryAfter / 60);
        setError(`Too many sign-in attempts. Try again in about ${minutes} minute${minutes === 1 ? '' : 's'}.`);
      } else {
        setError(err.message || 'Login failed. Please check your credentials.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fc-auth-page">
      <div className="fc-auth-card">
        {/* Brand Header */}
        <div className="fc-auth-header">
          <div className="fc-brand-icon-box" style={{ margin: '0 auto 12px' }}>
            <Sparkles size={20} className="fc-brand-sparkle" />
          </div>
          <h1>FlowClaim</h1>
          <p>{location.state?.workspace ? `Sign in to access ${location.state.workspace}` : 'Sign in to your expense workspace'}</p>
        </div>

        {showNotice&&location.state?.notice&&<p role="status" style={{padding:12,background:"#e7f4ec",borderRadius:8}}>{location.state.notice}</p>}
        {error && <div className="fc-auth-error" role="alert">{error}</div>}

        {/* Form */}
        <form onSubmit={handleSubmit} className="fc-auth-form">
          <div className="fc-input-group">
            <label className="fc-input-label" htmlFor="login-email">Corporate Email</label>
            <div className="fc-auth-input-wrap">
              <Mail size={16} className="fc-auth-input-icon" />
              <input
                type="email"
                id="login-email" autoComplete="email" name="email"
                placeholder="name@flowclaim.internal"
                value={formData.email}
                onChange={handleChange}
                className="fc-input fc-auth-input"
                required
              />
            </div>
          </div>

          <div className="fc-input-group">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label className="fc-input-label" htmlFor="login-password">Password</label>
              <Link to="/forgot-password" className="fc-auth-forgot-link">
                Forgot password?
              </Link>
            </div>
            <div className="fc-auth-input-wrap">
              <Lock size={16} className="fc-auth-input-icon" />
              <input
                type={showPassword ? 'text' : 'password'}
                id="login-password" autoComplete="current-password" name="password"
                placeholder="••••••••••••"
                value={formData.password}
                onChange={handleChange}
                className="fc-input fc-auth-input"
                required
              />
              <button
                type="button"
                aria-label={showPassword?"Hide password":"Show password"} className="fc-auth-eye-btn"
                onClick={() => setShowPassword(!showPassword)}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <button type="submit" disabled={loading} className="fc-btn fc-btn-primary fc-auth-submit-btn">
            <span>{loading ? 'Authenticating...' : 'Sign In to Workspace'}</span>
            <ArrowRight size={16} />
          </button>
        </form>

        <div className="fc-auth-footer">
          <span>New to FlowClaim?</span>
          <Link to="/register" className="fc-auth-link">
            Create an Account
          </Link>
        </div>
        {location.state?.workspace !== 'Administration' && (
          <div className="fc-auth-footer">
            <Link to="/admin" className="fc-auth-link">Administrator sign-in</Link>
          </div>
        )}
      </div>
    </div>
  );
}
