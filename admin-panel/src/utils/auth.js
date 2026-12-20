import axios from 'axios';

// Token del admin guardado en localStorage. Lo emite POST /api/admin/login.
const TOKEN_KEY = 'baal_admin_token';
export const LOGOUT_EVENT = 'baal-admin-logout';

export const getToken = () => localStorage.getItem(TOKEN_KEY);

export const setToken = (token) => localStorage.setItem(TOKEN_KEY, token);

const clearToken = () => localStorage.removeItem(TOKEN_KEY);

// Cierra la sesion local: borra el token y avisa a App para volver al login.
export const logout = () => {
  clearToken();
  window.dispatchEvent(new Event(LOGOUT_EVENT));
};

// Interceptores globales de axios: anaden el token a cada peticion y, si el
// servidor responde 401 (token expirado o invalido), cierran la sesion.
export const setupAuthInterceptors = () => {
  axios.interceptors.request.use((config) => {
    const token = getToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  });

  axios.interceptors.response.use(
    (response) => response,
    (error) => {
      const isLoginCall = (error.config?.url || '').includes('/admin/login');
      if (error.response?.status === 401 && !isLoginCall && getToken()) {
        logout();
      }
      return Promise.reject(error);
    }
  );
};
