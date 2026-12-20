import { useEffect, useState } from 'react';
import Login from './components/Login';
import Navigation from './components/Navigation';
import Dashboard from './components/Dashboard';
import ServicesManager from './components/ServicesManager';
import BarbersManager from './components/BarbersManager';
import Clientes from './components/Clientes';
import Inventario from './components/Inventario';
import Vender from './components/Vender';
import Finanzas from './components/Finanzas';
import Fidelizacion from './components/Fidelizacion';
import Estadisticas from './components/Estadisticas';
import { getToken, logout, LOGOUT_EVENT } from './utils/auth.js';
import './App.css';

function App() {
  const [activeTab, setActiveTab] = useState('agenda');
  // Sin token guardado no se muestra ninguna pestaña: solo el login.
  const [authenticated, setAuthenticated] = useState(() => Boolean(getToken()));

  useEffect(() => {
    const handleLogout = () => setAuthenticated(false);
    window.addEventListener(LOGOUT_EVENT, handleLogout);
    return () => window.removeEventListener(LOGOUT_EVENT, handleLogout);
  }, []);

  if (!authenticated) {
    return <Login onLogin={() => setAuthenticated(true)} />;
  }

  return (
    <div className="app-shell">
      <Navigation activeTab={activeTab} onTabChange={setActiveTab} onLogout={logout} />

      <main className="app-main">
        {activeTab === 'agenda' && <Dashboard />}
        {activeTab === 'servicios' && <ServicesManager />}
        {activeTab === 'barberos' && <BarbersManager />}
        {activeTab === 'clientes' && <Clientes />}
        {activeTab === 'productos' && <Inventario />}
        {activeTab === 'vender' && <Vender />}
        {activeTab === 'finanzas' && <Finanzas />}
        {activeTab === 'fidelizacion' && <Fidelizacion />}
        {activeTab === 'estadisticas' && <Estadisticas />}
      </main>
    </div>
  );
}

export default App;
