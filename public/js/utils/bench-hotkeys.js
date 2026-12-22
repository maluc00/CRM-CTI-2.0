(function attachBenchHotkeys(global) {
  'use strict';

  let deliverLock = false;

  function scrollSelectedIntoView() {
    setTimeout(() => {
      const el = document.querySelector('.os-card.is-selected, .surgical-queue-item.is-active, .data-table tr.is-selected, .list-card.is-selected');
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ block: 'nearest' });
      }
    }, 0);
  }

  function handle({
    key,
    rerender,
    getState,
    setState,
    scheduleStatusWithUndo
  }) {
    const { latestOrders, visibleOrders, selectedIdx, focusWorkbench, benchScope, benchViewMode } = getState();
    const baseVisible = Array.isArray(visibleOrders) ? visibleOrders : latestOrders;
    const activeList = (focusWorkbench && global.CTI_SURGICAL_MODE)
      ? global.CTI_SURGICAL_MODE.getFilteredOrders(baseVisible, benchScope)
      : baseVisible;
    const k = String(key || '').toLowerCase();

    if (k === 'v') {
      if (benchScope === 'ativa') {
        setState({ benchViewMode: benchViewMode === 'kanban' ? 'lista' : 'kanban' });
        rerender(false);
        return true;
      }
      return false;
    }
    if (k === 'f') {
      setState({ focusWorkbench: !focusWorkbench });
      rerender(false);
      scrollSelectedIntoView();
      return true;
    }
    if (activeList.length === 0) return false;
    if (k === 'j' || k === 'k' || k === 'arrowdown' || k === 'arrowup') {
      const isBack = k === 'k' || k === 'arrowup';
      const curId = latestOrders[selectedIdx]?.id;
      const curPos = activeList.findIndex((o) => o.id === curId);
      const pos = curPos >= 0 ? curPos : 0;
      const pick = activeList[(pos + (isBack ? -1 : 1) + activeList.length) % activeList.length];
      setState({ selectedIdx: Math.max(0, latestOrders.findIndex((o) => o.id === pick.id)) });
      rerender(false);
      scrollSelectedIntoView();
      return true;
    }
    const cur = activeList.find((o) => o.id === latestOrders[selectedIdx]?.id) || activeList[0];
    if (!cur) return false;
    if (k === 'p') { global.CTI_PRINTER.printOrderById(cur.id); return true; }
    if (k === 'w') { global.CTI_RECEIPT_IMAGE?.openReceiptShareModal(cur.id, { order: cur }); return true; }
    if (k === ' ' || k === 'enter') { global.CTI_MODAL_OS_DETAIL.open(cur.id, { onUpdated: () => rerender(true) }); return true; }
    if (k === 'e' && cur.status === 'PRONTO') {
      if (deliverLock) return true;
      if (Number(cur.saldo_devedor) > 0.009) {
        deliverLock = true;
        setTimeout(() => { deliverLock = false; }, 600);
        global.CTI_MODAL_OS_DETAIL.openSettlementModal(cur, () => rerender(true));
      } else {
        deliverLock = true;
        global.CTI_API.post(`/api/os/${cur.id}/status`, { status: 'ENTREGUE' }).then(() => {
          global.CTI_UI.Toast.show(`${cur.codigo_os} entregue.`, 'ok');
          rerender(true);
        }).catch((err) => global.CTI_UI.Toast.show(err.message, 'danger')).finally(() => {
          deliverLock = false;
        });
      }
      return true;
    }
    if (['1', '2', '3'].includes(k)) {
      const target = k === '1' ? 'FILA' : (k === '2' ? 'BANCADA' : 'PRONTO');
      if (cur.status === target || cur.status === 'ENTREGUE' || cur.status === 'CANCELADA') return true;
      scheduleStatusWithUndo(cur, target, rerender);
      return true;
    }
    return false;
  }

  global.CTI_BENCH_HOTKEYS = { handle };
})(window);
