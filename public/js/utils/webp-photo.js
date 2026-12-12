(function attachWebpPhoto(global) {
  'use strict';

  function compressFileToWebP(file, maxDim = 800, quality = 0.75) {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error('Nenhum arquivo selecionado.'));
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Falha ao ler a imagem.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Formato de imagem invalido.'));
        img.onload = () => {
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width >= height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, width);
          canvas.height = Math.max(1, height);
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/webp', quality);
          if (!dataUrl.startsWith('data:image/webp')) {
            return reject(new Error('Navegador nao gerou imagem WebP.'));
          }
          return resolve(dataUrl);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function openPhotoLightbox(photos = [], initialId = null) {
    const { ModalManager, escapeHtml } = global.CTI_UI;
    if (!Array.isArray(photos) || photos.length === 0) return;

    const antesList = photos.filter((p) => p.momento === 'ANTES');
    const depoisList = photos.filter((p) => p.momento === 'DEPOIS');
    const canCompare = antesList.length > 0 && depoisList.length > 0;

    let compareMode = canCompare;
    let activeIdx = Math.max(0, photos.findIndex((p) => p.id === initialId));
    let zoom = 1;

    ModalManager.open({
      size: 'lg',
      title: 'Inspecao Fotografica (WebP)',
      subtitle: `${photos.length} foto(s) registrada(s) nesta OS`,
      bodyHtml: `
        <div class="module-actions" style="justify-content:space-between;">
          <div class="segmented">
            ${canCompare ? `<button type="button" class="segmented-btn ${compareMode ? 'is-active' : ''}" data-lb-mode="compare">Antes vs. Depois</button>` : ''}
            <button type="button" class="segmented-btn ${!compareMode ? 'is-active' : ''}" data-lb-mode="single">Foto Individual</button>
          </div>
          <div class="segmented">
            <button type="button" class="segmented-btn is-active" data-lb-zoom="1">1x</button>
            <button type="button" class="segmented-btn" data-lb-zoom="2">2x</button>
          </div>
        </div>
        <div id="lb-stage"></div>
        <div class="photo-strip" id="lb-thumbs">
          ${photos.map((p, idx) => `
            <button type="button" class="photo-thumb" data-lb-pick="${idx}" title="${escapeHtml(p.momento)}">
              <img src="${escapeHtml(p.url)}" alt="${escapeHtml(p.momento)}" />
              <span class="photo-thumb-tag">${escapeHtml(p.momento)}</span>
            </button>
          `).join('')}
        </div>
      `,
      onMount: (win) => {
        const stage = win.querySelector('#lb-stage');

        function renderStage() {
          if (compareMode && canCompare) {
            const a = antesList[antesList.length - 1];
            const d = depoisList[depoisList.length - 1];
            stage.innerHTML = `
              <div class="lightbox-compare">
                <div class="lightbox-frame">
                  <p class="eyebrow" style="padding:8px; color:#FFF;">ANTES</p>
                  <img src="${escapeHtml(a.url)}" alt="Antes" style="transform:scale(${zoom});" />
                </div>
                <div class="lightbox-frame">
                  <p class="eyebrow" style="padding:8px; color:#FFF;">DEPOIS</p>
                  <img src="${escapeHtml(d.url)}" alt="Depois" style="transform:scale(${zoom});" />
                </div>
              </div>
            `;
            return;
          }
          const cur = photos[activeIdx] || photos[0];
          stage.innerHTML = `
            <div class="lightbox-frame">
              <p class="eyebrow" style="padding:8px; color:#FFF;">${escapeHtml(cur.momento)}</p>
              <img src="${escapeHtml(cur.url)}" alt="${escapeHtml(cur.momento)}" style="transform:scale(${zoom});" />
            </div>
          `;
        }

        for (const btn of win.querySelectorAll('[data-lb-mode]')) {
          btn.addEventListener('click', () => {
            compareMode = btn.getAttribute('data-lb-mode') === 'compare';
            for (const b of win.querySelectorAll('[data-lb-mode]')) b.classList.toggle('is-active', b === btn);
            renderStage();
          });
        }
        for (const btn of win.querySelectorAll('[data-lb-zoom]')) {
          btn.addEventListener('click', () => {
            zoom = Number(btn.getAttribute('data-lb-zoom') || 1);
            for (const b of win.querySelectorAll('[data-lb-zoom]')) b.classList.toggle('is-active', b === btn);
            renderStage();
          });
        }
        for (const btn of win.querySelectorAll('[data-lb-pick]')) {
          btn.addEventListener('click', () => {
            compareMode = false;
            activeIdx = Number(btn.getAttribute('data-lb-pick'));
            for (const b of win.querySelectorAll('[data-lb-mode]')) {
              b.classList.toggle('is-active', b.getAttribute('data-lb-mode') === 'single');
            }
            renderStage();
          });
        }

        renderStage();
      }
    });
  }

  global.CTI_WEBP = {
    compressFileToWebP,
    openPhotoLightbox
  };
})(window);
