(function attachAuthScreen(global) {
  'use strict';

  function renderAuthScreen(rootEl, status, onSuccess) {
    const { escapeHtml, Toast } = global.CTI_UI;
    const { getDefaultBrandSvgForMode } = global.CTI_ICONS;
    const settings = status.settings || {};
    const brandName = settings.brand_name || 'CTI Pro Oficina';
    const brandSlogan = settings.brand_slogan || 'Oficina de Precisao Optica';
    const brandSvg = settings.brand_icon_svg || getDefaultBrandSvgForMode(settings.operation_mode);

    let mode = 'LAN_PIN';
    if (status.lan_authorized) {
      mode = status.setup_required ? 'SETUP' : 'LOGIN';
    }

    let preferredStartMode = 'BALCAO';

    function focusFirst() {
      setTimeout(() => {
        const input = rootEl.querySelector('input:not([type="hidden"])');
        if (input) input.focus();
      }, 25);
    }

    if (mode === 'LAN_PIN') {
      rootEl.innerHTML = `
        <main class="auth-screen">
          <section class="card auth-card">
            <div class="auth-brand">
              <div class="brand-mark">${brandSvg}</div>
              <div>
                <p class="eyebrow">Acesso Rede Local</p>
                <h1>${escapeHtml(brandName)}</h1>
              </div>
            </div>
            <p class="form-hint">Este dispositivo esta acessando pela rede Wi-Fi. Informe o PIN de Rede exibido no computador principal.</p>
            <form id="auth-lan-form" class="auth-form">
              <div class="form-group">
                <label class="form-label" for="auth-lan-pin">PIN de Rede (4 a 6 digitos)</label>
                <input id="auth-lan-pin" class="form-control mono" type="password" inputmode="numeric" maxlength="6" placeholder="Digite o PIN" required />
              </div>
              <p id="auth-error-msg" class="form-error hidden"></p>
              <button type="submit" class="btn btn-accent">Liberar Dispositivo</button>
            </form>
          </section>
        </main>
      `;
      const form = rootEl.querySelector('#auth-lan-form');
      const errEl = rootEl.querySelector('#auth-error-msg');
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        errEl.classList.add('hidden');
        try {
          const pin = rootEl.querySelector('#auth-lan-pin').value.trim();
          await global.CTI_API.post('/api/system/verify-lan-pin', { pin }, { skipAuthHook: true });
          Toast.show('Dispositivo liberado na rede local.', 'ok');
          if (onSuccess) onSuccess();
        } catch (err) {
          errEl.textContent = err.message;
          errEl.classList.remove('hidden');
        }
      });
      focusFirst();
      return;
    }

    if (mode === 'SETUP') {
      rootEl.innerHTML = `
        <main class="auth-screen">
          <section class="card auth-card">
            <div class="auth-brand">
              <div class="brand-mark">${brandSvg}</div>
              <div>
                <p class="eyebrow">Primeiro Acesso</p>
                <h1>${escapeHtml(brandName)}</h1>
              </div>
            </div>
            <p class="form-hint">Crie o primeiro usuario Gestor para destravar o sistema e configurar o PIN de Gestao.</p>
            <form id="auth-setup-form" class="auth-form">
              <div class="form-group">
                <label class="form-label" for="setup-nome">Nome completo</label>
                <input id="setup-nome" class="form-control" type="text" placeholder="Ex: Allan" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="setup-login">Login pessoal</label>
                <input id="setup-login" class="form-control" type="text" placeholder="Ex: allan" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="setup-senha">Senha pessoal (min. 4 caracteres)</label>
                <input id="setup-senha" class="form-control" type="password" minlength="4" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="setup-pin">PIN de Gestao (4 a 8 digitos)</label>
                <input id="setup-pin" class="form-control mono" type="password" inputmode="numeric" maxlength="8" placeholder="Ex: 4321" required />
                <span class="form-hint">Usado para liberar opcoes avancadas quando o sistema estiver no Modo Balcao.</span>
              </div>
              <p id="auth-error-msg" class="form-error hidden"></p>
              <button type="submit" class="btn btn-accent">Criar Gestor e Entrar</button>
            </form>
          </section>
        </main>
      `;
      const form = rootEl.querySelector('#auth-setup-form');
      const errEl = rootEl.querySelector('#auth-error-msg');
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        errEl.classList.add('hidden');
        try {
          await global.CTI_API.post('/api/auth/setup', {
            nome: rootEl.querySelector('#setup-nome').value.trim(),
            login: rootEl.querySelector('#setup-login').value.trim(),
            senha: rootEl.querySelector('#setup-senha').value,
            gestao_pin: rootEl.querySelector('#setup-pin').value.trim()
          }, { skipAuthHook: true });
          Toast.show('Operador Gestor cadastrado.', 'ok');
          if (onSuccess) onSuccess('GESTAO');
        } catch (err) {
          errEl.textContent = err.message;
          errEl.classList.remove('hidden');
        }
      });
      focusFirst();
      return;
    }

    rootEl.innerHTML = `
      <main class="auth-screen">
        <section class="card auth-card">
          <div class="auth-brand">
            <div class="brand-mark">${brandSvg}</div>
            <div>
              <p class="eyebrow">Boas-Vindas</p>
              <h1>${escapeHtml(brandName)}</h1>
              <p class="form-hint">${escapeHtml(brandSlogan)}</p>
            </div>
          </div>
          <form id="auth-login-form" class="auth-form">
            <div class="form-group">
              <label class="form-label" for="login-user">Usuario / Login</label>
              <input id="login-user" class="form-control" type="text" placeholder="Seu login" required />
            </div>
            <div class="form-group">
              <label class="form-label" for="login-pass">Senha pessoal</label>
              <input id="login-pass" class="form-control" type="password" placeholder="Sua senha" required />
            </div>
            <div class="form-group">
              <span class="form-label">Iniciar sessao em</span>
              <div class="auth-mode-grid">
                <button type="button" class="auth-mode-option is-active" data-start-mode="BALCAO">
                  <strong>Balcao</strong>
                  <div class="form-hint">Tela limpa e rapida para o dia a dia</div>
                </button>
                <button type="button" class="auth-mode-option" data-start-mode="GESTAO">
                  <strong>Gestao</strong>
                  <div class="form-hint">BI, estoque, ajustes e auditoria</div>
                </button>
              </div>
            </div>
            <p id="auth-error-msg" class="form-error hidden"></p>
            <button type="submit" class="btn btn-accent">Entrar no Sistema</button>
          </form>
        </section>
      </main>
    `;

    for (const optBtn of rootEl.querySelectorAll('[data-start-mode]')) {
      optBtn.addEventListener('click', () => {
        preferredStartMode = optBtn.getAttribute('data-start-mode');
        for (const el of rootEl.querySelectorAll('[data-start-mode]')) {
          el.classList.toggle('is-active', el === optBtn);
        }
      });
    }

    const form = rootEl.querySelector('#auth-login-form');
    const errEl = rootEl.querySelector('#auth-error-msg');
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errEl.classList.add('hidden');
      try {
        const res = await global.CTI_API.post('/api/auth/login', {
          login: rootEl.querySelector('#login-user').value.trim(),
          senha: rootEl.querySelector('#login-pass').value
        }, { skipAuthHook: true });
        const finalMode = res.operator?.perfil === 'GESTAO' ? preferredStartMode : 'BALCAO';
        Toast.show(`Bem-vindo, ${res.operator?.nome || 'operador'}.`, 'ok');
        if (onSuccess) onSuccess(finalMode);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    });
    focusFirst();
  }

  global.CTI_AUTH_SCREEN = { renderAuthScreen };
})(window);
