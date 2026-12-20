const COUNTRY_CODES = [
  { code: '51', label: 'PE +51' },
  { code: '1', label: 'US/CA +1' },
  { code: '34', label: 'ES +34' },
  { code: '52', label: 'MX +52' },
  { code: '54', label: 'AR +54' },
  { code: '55', label: 'BR +55' },
  { code: '56', label: 'CL +56' },
  { code: '57', label: 'CO +57' },
  { code: '591', label: 'BO +591' },
  { code: '593', label: 'EC +593' },
  { code: '598', label: 'UY +598' }
];

// Separa un numero guardado (ej: "51987654321") en codigo de pais + resto,
// buscando el codigo conocido mas largo que calce al inicio. Si no matchea
// ninguno, asume Peru (+51) y deja el numero tal cual.
export const splitPhone = (value) => {
  const digits = (value || '').replace(/\D/g, '');
  const sorted = [...COUNTRY_CODES].sort((a, b) => b.code.length - a.code.length);
  for (const c of sorted) {
    if (digits.startsWith(c.code)) {
      return { code: c.code, number: digits.slice(c.code.length) };
    }
  }
  return { code: '51', number: digits };
};

export const joinPhone = (code, number) => `${code}${(number || '').replace(/\D/g, '')}`;

// Selector de codigo de pais (+51 por defecto, con opcion de cambiarlo) +
// input del numero. Se usa en todos los formularios que piden telefono,
// tanto en el panel admin como en el sitio publico.
export default function PhoneInput({ code, number, onCodeChange, onNumberChange, id, required, autoFocus }) {
  return (
    <div className="phone-input-row">
      <select
        className="phone-input-code"
        value={code}
        onChange={e => onCodeChange(e.target.value)}
        aria-label="Código de país"
      >
        {COUNTRY_CODES.map(c => (
          <option key={c.code} value={c.code}>{c.label}</option>
        ))}
      </select>
      <input
        id={id}
        type="tel"
        className="phone-input-number"
        value={number}
        onChange={e => onNumberChange(e.target.value)}
        placeholder="Número de celular"
        required={required}
        autoFocus={autoFocus}
      />
    </div>
  );
}
