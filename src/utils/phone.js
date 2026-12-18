'use strict';

class PhoneValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = 400;
  }
}

function normalizePhoneE164(raw) {
  const input = String(raw || '').trim();
  if (!input) {
    throw new PhoneValidationError('Telefone/WhatsApp e obrigatorio.');
  }

  if (input.startsWith('+')) {
    const cleanIntl = '+' + input.slice(1).replace(/\D/g, '');
    if (!/^\+\d{10,15}$/.test(cleanIntl)) {
      throw new PhoneValidationError('Telefone internacional invalido para padrao E.164.');
    }
    return cleanIntl;
  }

  let digits = input.replace(/\D/g, '');
  if (digits.startsWith('00') && digits.length >= 12) {
    const intl = '+' + digits.slice(2);
    if (/^\+\d{10,15}$/.test(intl)) return intl;
  }

  if ((digits.length === 11 || digits.length === 12) && digits.startsWith('0')) {
    digits = digits.slice(1);
  }

  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    return '+' + digits;
  }

  if (digits.length === 10 || digits.length === 11) {
    const ddd = Number(digits.slice(0, 2));
    if (ddd < 11 || ddd > 99) {
      throw new PhoneValidationError('DDD brasileiro invalido.');
    }
    return '+55' + digits;
  }

  throw new PhoneValidationError('Informe o WhatsApp/Telefone com DDD valido (10 ou 11 digitos).');
}

function formatPhoneBr(e164) {
  const clean = String(e164 || '').trim();
  if (!clean) return '';
  if (clean.startsWith('+55')) {
    const local = clean.slice(3);
    if (local.length === 11) {
      return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
    }
    if (local.length === 10) {
      return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
    }
  }
  return clean;
}

function isLandlineBr(e164) {
  const clean = String(e164 || '').trim();
  if (!clean.startsWith('+55')) return false;
  const local = clean.slice(3);
  if (local.length === 10) return true;
  if (local.length === 11 && local[2] !== '9') return true;
  return false;
}

function normalizeCep(raw) {
  const input = String(raw || '').trim();
  if (!input) return '';
  const digits = input.replace(/\D/g, '');
  if (digits.length !== 8) {
    throw new PhoneValidationError('CEP deve conter exatamente 8 digitos.');
  }
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

function digitsOnly(raw) {
  return String(raw || '').replace(/\D/g, '');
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
  const calc = (base, weights) => {
    let sum = 0;
    for (let i = 0; i < weights.length; i += 1) sum += Number(base[i]) * weights[i];
    const rem = sum % 11;
    return rem < 2 ? 0 : 11 - rem;
  };
  const d1 = calc(d, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  if (d1 !== Number(d[12])) return false;
  const d2 = calc(d, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d2 === Number(d[13]);
}

function normalizeCpfCnpj(raw) {
  const input = String(raw || '').trim();
  if (!input) return '';
  const digits = digitsOnly(input);
  if (digits.length === 11) {
    if (!isValidCpf(digits)) {
      throw new PhoneValidationError('CPF invalido. Confira os 11 digitos informados.');
    }
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
  }
  if (digits.length === 14) {
    if (!isValidCnpj(digits)) {
      throw new PhoneValidationError('CNPJ invalido. Confira os 14 digitos informados.');
    }
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
  }
  throw new PhoneValidationError('CPF deve ter 11 digitos ou CNPJ 14 digitos.');
}

function normalizeIsoDate(raw, fieldLabel = 'Data') {
  const input = String(raw || '').trim();
  if (!input) return null;
  let year;
  let month;
  let day;
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input);
  const brMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(input);
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else if (brMatch) {
    day = Number(brMatch[1]);
    month = Number(brMatch[2]);
    year = Number(brMatch[3]);
  } else {
    throw new PhoneValidationError(`${fieldLabel} invalida. Use o formato DD/MM/AAAA ou AAAA-MM-DD.`);
  }
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    throw new PhoneValidationError(`${fieldLabel} invalida.`);
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    throw new PhoneValidationError(`${fieldLabel} inexistente no calendario.`);
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

module.exports = {
  digitsOnly,
  isValidCpf,
  isValidCnpj,
  normalizePhoneE164,
  formatPhoneBr,
  isLandlineBr,
  normalizeCep,
  normalizeCpfCnpj,
  normalizeIsoDate
};
