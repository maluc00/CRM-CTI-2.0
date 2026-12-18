(function attachCtiFormatMasks(global) {
  'use strict';

  const BRL_NUM_FMT = new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

  function digitsOnly(raw) {
    return String(raw ?? '').replace(/\D/g, '');
  }

  function canonicalKey(raw) {
    return String(raw ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  function parseMoney(raw) {
    if (typeof raw === 'number') {
      return Number.isFinite(raw) ? Math.round((raw + Number.EPSILON) * 100) / 100 : 0;
    }
    let s = String(raw ?? '').replace(/\u00A0/g, ' ').replace(/R\$/gi, '').replace(/\s+/g, '').trim();
    if (!s || !/^[+-]?[\d.,]+$/.test(s)) return 0;

    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    if (lastComma !== -1 && lastDot !== -1) {
      s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    } else if (lastComma !== -1) {
      if ((s.match(/,/g) || []).length > 1) return 0;
      s = s.replace(',', '.');
    } else if ((s.match(/\./g) || []).length > 1) {
      return 0;
    }

    const num = Number(s);
    return Number.isFinite(num) ? Math.round((num + Number.EPSILON) * 100) / 100 : 0;
  }

  function formatBrl(value) {
    const rounded = parseMoney(value);
    const formatted = BRL_NUM_FMT.format(Math.abs(rounded));
    return (rounded < 0 ? '-R$ ' : 'R$ ') + formatted;
  }

  function formatMoneyInput(value) {
    const rounded = Math.max(0, parseMoney(value));
    return BRL_NUM_FMT.format(rounded);
  }

  function maskMoneyCents(raw) {
    const digits = digitsOnly(raw).slice(0, 11);
    if (!digits) return '';
    const num = Number(digits) / 100;
    return BRL_NUM_FMT.format(num);
  }

  function maskPhoneBr(raw) {
    const text = String(raw ?? '').trimStart();
    if (text.startsWith('+')) {
      return `+${digitsOnly(text).slice(0, 15)}`;
    }
    const d = digitsOnly(text).slice(0, 11);
    if (!d) return '';
    if (d.length <= 2) return `(${d}`;
    if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
    if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  }

  function maskCpfCnpj(raw) {
    const d = digitsOnly(raw).slice(0, 14);
    if (!d) return '';
    if (d.length <= 11) {
      if (d.length <= 3) return d;
      if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
      if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
      return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
    }
    if (d.length <= 12) {
      return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8)}`;
    }
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  }

  function isValidCpf(raw) {
    const d = digitsOnly(raw);
    if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
    let sum = 0;
    for (let i = 0; i < 9; i += 1) sum += Number(d[i]) * (10 - i);
    let check = (sum * 10) % 11;
    if (check === 10) check = 0;
    if (check !== Number(d[9])) return false;

    sum = 0;
    for (let i = 0; i < 10; i += 1) sum += Number(d[i]) * (11 - i);
    check = (sum * 10) % 11;
    if (check === 10) check = 0;
    return check === Number(d[10]);
  }

  function isValidCnpj(raw) {
    const d = digitsOnly(raw);
    if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
    const calc = (weights) => {
      let sum = 0;
      for (let i = 0; i < weights.length; i += 1) sum += Number(d[i]) * weights[i];
      const rem = sum % 11;
      return rem < 2 ? 0 : 11 - rem;
    };
    const d1 = calc([5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    if (d1 !== Number(d[12])) return false;
    const d2 = calc([6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
    return d2 === Number(d[13]);
  }

  function isValidCpfCnpj(raw) {
    const d = digitsOnly(raw);
    if (!d) return true;
    if (d.length === 11) return isValidCpf(d);
    if (d.length === 14) return isValidCnpj(d);
    return false;
  }

  function maskCep(raw) {
    const d = digitsOnly(raw).slice(0, 8);
    if (d.length <= 5) return d;
    return `${d.slice(0, 5)}-${d.slice(5)}`;
  }

  function maskTimeHm(raw) {
    const d = digitsOnly(raw).slice(0, 4);
    if (!d) return '';
    if (d.length <= 2) {
      return d.length === 2 && Number(d) > 23 ? '23' : d;
    }
    const hh = Number(d.slice(0, 2)) > 23 ? '23' : d.slice(0, 2);
    const mmRaw = d.slice(2);
    const mm = mmRaw.length === 2 && Number(mmRaw) > 59 ? '59' : mmRaw;
    return `${hh}:${mm}`;
  }

  function formatDateBr(raw) {
    const text = String(raw || '').trim();
    if (!text) return '-';
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(text)) return text;
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
    if (!m) return text;
    return `${m[3]}/${m[2]}/${m[1]}`;
  }

  function formatDateTimeBr(raw) {
    const text = String(raw || '').trim();
    if (!text) return '-';
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(text);
    if (!m) return text;
    const datePart = `${m[3]}/${m[2]}/${m[1]}`;
    return m[4] ? `${datePart} ${m[4]}:${m[5]}` : datePart;
  }

  function applyMaskValue(kind, val) {
    if (kind === 'phone') return maskPhoneBr(val);
    if (kind === 'cpf-cnpj') return maskCpfCnpj(val);
    if (kind === 'money') return maskMoneyCents(val);
    if (kind === 'cep') return maskCep(val);
    if (kind === 'time') return maskTimeHm(val);
    if (kind === 'digits') return digitsOnly(val);
    return val;
  }

  function bindGlobalInputMasks(root = document) {
    if (!root || root.__ctiMasksBound) return;
    root.__ctiMasksBound = true;
    root.addEventListener('input', (ev) => {
      const target = ev.target;
      if (!target || typeof target.getAttribute !== 'function') return;
      const maskKind = target.getAttribute('data-mask');
      if (!maskKind) return;
      const next = applyMaskValue(maskKind, target.value);
      if (target.value !== next) {
        target.value = next;
      }
    }, true);
  }

  bindGlobalInputMasks(document);

  global.CTI_FMT = {
    digitsOnly,
    canonicalKey,
    parseMoney,
    formatBrl,
    formatMoneyInput,
    maskMoneyCents,
    maskPhoneBr,
    maskCpfCnpj,
    isValidCpf,
    isValidCnpj,
    isValidCpfCnpj,
    maskCep,
    maskTimeHm,
    formatDateBr,
    formatDateTimeBr,
    bindGlobalInputMasks
  };
})(window);
