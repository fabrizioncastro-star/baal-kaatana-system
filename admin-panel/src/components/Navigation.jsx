import { useState } from 'react';
import { Calendar, Scissors, Users, Contact, Package, ShoppingCart, Wallet, Gift, BarChart3, LogOut, Menu, X } from 'lucide-react';
import logo from '../assets/LOGO.png';
import WhatsAppBot from './WhatsAppBot';
import './Navigation.css';

const TABS = [
  { id: 'agenda', label: 'Agenda', icon: Calendar },
  { id: 'servicios', label: 'Servicios', icon: Scissors },
  { id: 'barberos', label: 'Barberos', icon: Users },
  { id: 'clientes', label: 'Clientes', icon: Contact },
  { id: 'productos', label: 'Productos', icon: Package },
  { id: 'vender', label: 'Vender', icon: ShoppingCart },
  { id: 'finanzas', label: 'Finanzas', icon: Wallet },
  { id: 'fidelizacion', label: 'Fidelización', icon: Gift },
  { id: 'estadisticas', label: 'Estadísticas', icon: BarChart3 }
];

export default function Navigation({ activeTab, onTabChange, onLogout }) {
  // En móvil el menú es un botón "hamburguesa" que despliega la lista de pestañas.
  const [menuOpen, setMenuOpen] = useState(false);

  const selectTab = (id) => {
    onTabChange(id);
    setMenuOpen(false);
  };

  return (
    <aside className={`sidebar ${menuOpen ? 'menu-open' : ''}`}>
      <div className="brand">
        <img src={logo} alt="Baal Kaatana" className="brand-logo" />
        <span className="brand-text">
          Baal Kaatana
          <em>Barber Admin</em>
        </span>
        <button
          type="button"
          className="side-menu-toggle"
          aria-expanded={menuOpen}
          aria-controls="side-nav"
          onClick={() => setMenuOpen(open => !open)}
        >
          {menuOpen ? <X size={20} /> : <Menu size={20} />}
          <span>{menuOpen ? 'Cerrar' : 'Menú'}</span>
        </button>
      </div>
      <nav className="side-tabs" id="side-nav">
        {TABS.map(tab => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              className={`side-tab ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => selectTab(tab.id)}
              title={tab.label}
              aria-label={tab.label}
            >
              <Icon size={19} />
              <span className="side-tab-label">{tab.label}</span>
            </button>
          );
        })}
      </nav>
      <div className="side-footer">
        <WhatsAppBot />
        <button className="side-tab logout-btn" onClick={onLogout} title="Cerrar sesión" aria-label="Cerrar sesión">
          <LogOut size={19} />
          <span className="side-tab-label">Cerrar sesión</span>
        </button>
      </div>
    </aside>
  );
}
