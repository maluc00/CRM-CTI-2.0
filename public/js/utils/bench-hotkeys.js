(function attachBenchHotkeys(global) {
  'use strict';

  function handle({
    key,
    rerender,
    getState,
    setState,
    scheduleStatusWithUndo
  }) {
    const { latestOrders, selectedIdx, focusWorkbench, benchScope, benchViewMode } = getState();
    const activeList = (focusWorkbench && global.CTI_SURGICAL_MODE)
      ? global.CTI_SURGICAL_MODE.getFilteredOrders(latestOrders, benchScope)
      : latestOrders;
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
      return true;
    }
    if (activeList.length === 0) return false;
    if (k === 'j' || k === 'k' || k === 'arrowdown' || k === 'arrowup') {
      const isBack = k === 'k' || k === 'arrowup';
      const pos = Math.max(0, activeList.findIndex((o) => o.id === latestOrders[selectedIdx]?.id));
      const pick = activeList[(pos + (isBack ? -1 : 1) + activeList.length) % activeList.length];
      setState({ selectedIdx: Math.max(0, latestOrders.findIndex((o) => o.id === pick.id)) });
      rerender(false);
      return true;
    }
    const cur = activeList.find((o) => o.id === latestOrders[selectedIdx]?.id) || activeList[0];
    if (!cur) return false;
    if (k === 'p') { global.CTI_PRINTER.printOrderById(cur.id); return true; }
    if (k === ' ' || k === 'enter') { global.CTI_MODAL_OS_DETAIL.open(cur.id, { onUpdated: () => rerender(true) }); return true; }
    if (k === 'e' && cur.status === 'PRONTO') {
      if (Number(cur.saldo_devedor) > 0.009) {
        global.CTI_MODAL_OS_DETAIL.openSettlementModal(cur, () => rerender(true));
      } else {
        global.CTI_API.post(`/api/os/${cur.id}/status`, { status: 'ENTREGUE' }).then(() => {
          global.CTI_UI.Toast.show(`${cur.codigo_os} entregue.`, 'ok');
          rerender(true);
        }).catch((err) => global.CTI_UI.Toast.show(err.message, 'danger'));
      }
      return true;
    }
    if (['1', '2', '3', '4'].includes(k)) {
      const target = k === '1' ? 'FILA' : (k === '2' ? 'BANCADA' : (k === '3' ? 'PRONTO' : 'AGUARDANDO_PECA'));
      if (cur.status === target || cur.status === 'ENTREGUE' || cur.status === 'CANCELADA') return true;
      scheduleStatusWithUndo(cur, target, rerender);
      return true;
    }
    return false;
  }

  global.CTI_BENCH_HOTKEYS = { handle };
})(window);
