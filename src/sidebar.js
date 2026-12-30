// Боковая панель: списки Модули, Структура, Папка и выпадающий выбор каталогов/эталонов.

import { el } from './dom.js';
import { escapeText, formatRangeDiffText, state } from './state.js';

let actions = {
  openFile: () => {},
  openDirectory: () => {},
  loadAllQuickFiles: () => {},
  loadAllDirEntries: () => {},
  scrollToLine: () => {},
};

export function registerSidebarActions(nextActions) {
  actions = { ...actions, ...nextActions };
}

export function renderFolderSelect() {
  const folders = state.folders || [];
  const selected = (state.selectedFolder || '').toLowerCase();
  el.folderSelect.innerHTML = '';

  const groupDefs = [
    { key: 'epics', label: 'Эпики и задачи' },
    { key: 'config', label: 'Конфигурация' },
    { key: 'other', label: 'Обработки и папки' },
    { key: 'root', label: 'Рабочий корень' },
  ];

  for (const gd of groupDefs) {
    const items = folders.filter((f) => f.group === gd.key);
    if (items.length === 0) continue;
    const og = document.createElement('optgroup');
    og.label = gd.label;
    for (const f of items) {
      const opt = document.createElement('option');
      opt.value = f.path;
      opt.textContent = f.level > 0 ? `\u00A0\u00A0|- ${f.label}` : f.label;
      opt.title = f.path;
      if (f.path.toLowerCase() === selected) opt.selected = true;
      og.appendChild(opt);
    }
    el.folderSelect.appendChild(og);
  }

  if (el.diffBaseDirSelect) {
    const curVal = state.prefs.diffBaseDir || 'auto';
    el.diffBaseDirSelect.innerHTML = '';
    const fixed = [
      { value: 'auto', label: 'Авто (из чата / конфигурация)' },
      { value: 'none', label: 'Отключено (только Git / сессия)' },
    ];
    for (const item of fixed) {
      const opt = document.createElement('option');
      opt.value = item.value;
      opt.textContent = item.label;
      if (curVal === item.value) opt.selected = true;
      el.diffBaseDirSelect.appendChild(opt);
    }
    const baseCandidates = folders.filter((f) => f.group === 'config' || f.group === 'epics');
    if (baseCandidates.length > 0) {
      const og = document.createElement('optgroup');
      og.label = 'Папки проекта';
      for (const f of baseCandidates) {
        if (f.group === 'config' && f.level > 0) continue;
        const opt = document.createElement('option');
        opt.value = f.path;
        opt.textContent = f.level > 0 ? `\u00A0\u00A0|- ${f.label}` : f.label;
        opt.title = f.path;
        if (curVal.toLowerCase() === f.path.toLowerCase()) opt.selected = true;
        og.appendChild(opt);
      }
      el.diffBaseDirSelect.appendChild(og);
    }
    if (
      curVal !== 'auto' &&
      curVal !== 'none' &&
      !Array.from(el.diffBaseDirSelect.options).some((o) => o.value.toLowerCase() === curVal.toLowerCase())
    ) {
      const opt = document.createElement('option');
      opt.value = curVal;
      opt.textContent = curVal;
      opt.selected = true;
      el.diffBaseDirSelect.appendChild(opt);
    }
  }
}

export function renderChatFilterBar() {
  if (!el.chatFilterBar) return;
  const show = state.activeTab === 'quick' && state.chatFilterActive && state.highlightedFiles.size > 0;
  el.chatFilterBar.classList.toggle('hidden', !show);
  if (show && el.chatFilterText) {
    el.chatFilterText.textContent = `Отбор из чата (${state.highlightedFiles.size})`;
  }
}

export function renderStatusBadgeHtml(filePath) {
  const st = state.fileStatuses.get(String(filePath || '').toLowerCase()) || 'none';
  if (st === 'new' || st === 'new_session') {
    const title =
      st === 'new_session'
        ? 'Новый модуль (изменялся в текущей сессии)'
        : 'Новый модуль (отсутствует в базовом каталоге / Git HEAD)';
    return {
      cls: ' is-new',
      html: `<span class="new-badge" title="${title}">нов.</span>`,
    };
  }
  if (st === 'changed') {
    return {
      cls: ' is-changed',
      html: '<span class="changed-badge" title="Есть отличия от эталона / Git HEAD">изм.</span>',
    };
  }
  return { cls: '', html: '' };
}

export function renderSideList() {
  renderChatFilterBar();
  const filter = (el.sideFilter.value || '').trim().toLowerCase();
  el.sideList.innerHTML = '';

  if (state.activeTab === 'quick') {
    const items = (state.quickFiles || []).filter(
      (f) =>
        !filter ||
        f.relPath.toLowerCase().includes(filter) ||
        (f.displayTitle || '').toLowerCase().includes(filter)
    );
    if (items.length === 0) {
      el.sideList.innerHTML = '<div class="empty-state">Нет .bsl файлов в текущей папке</div>';
      return;
    }
    for (const f of items) {
      const hl = state.highlightedFiles.get(f.path.toLowerCase()) || null;
      const badge = renderStatusBadgeHtml(f.path);
      const isActive = Boolean(state.file && state.file.filePath.toLowerCase() === f.path.toLowerCase());
      const div = document.createElement('div');
      div.className = 'list-item' + badge.cls + (isActive ? ' active' : '');
      div.dataset.itemPath = f.path.toLowerCase();
      div.title = f.path;
      const mainTitle = f.moduleTitle || f.name;
      const subTitle = f.objectTitle || f.relPath;
      div.innerHTML =
        `<span class="item-icon icon-bsl">1С</span><span>${escapeText(mainTitle)}${
          subTitle && subTitle !== mainTitle
            ? `<span class="item-sub">${escapeText(subTitle)}</span>`
            : ''
        }</span>` + badge.html;
      div.addEventListener('click', () => actions.openFile(f.path, hl?.line || null));
      el.sideList.appendChild(div);
    }
    if (!state.chatFilterActive && state.quickTruncated) {
      const totalLabel = state.quickTotal > state.quickFiles.length ? state.quickTotal : `${state.quickFiles.length}+`;
      const more = document.createElement('div');
      more.className = 'load-more-bar';
      more.textContent = `Файлов: ${totalLabel} (показано ${state.quickFiles.length}) - Показать все`;
      more.addEventListener('click', () => actions.loadAllQuickFiles());
      el.sideList.appendChild(more);
    }
    return;
  }

  if (state.activeTab === 'outline') {
    const activeOutline = state.compareMode === 'orig' ? state.origOutline : state.outline;
    const items = (activeOutline || []).filter(
      (it) => !filter || it.name.toLowerCase().includes(filter)
    );
    if (items.length === 0) {
      el.sideList.innerHTML = '<div class="empty-state">Нет областей и методов</div>';
      return;
    }
    for (const it of items) {
      const div = document.createElement('div');
      const isCurrentMethod = state.activeOutlineLine === it.line;
      const isCurrentRegion = it.kind === 'region' && state.activeRegionLine === it.line && !isCurrentMethod;
      div.className =
        'list-item' +
        (isCurrentMethod ? ' active' : '') +
        (isCurrentRegion ? ' active-region' : '');
      div.dataset.outlineLine = String(it.line);
      div.style.paddingLeft = `${10 + Math.min(it.depth, 4) * 12}px`;
      let icon = '#';
      let iconCls = 'icon-region';
      if (it.kind === 'proc') {
        icon = 'p()';
        iconCls = 'icon-proc';
      } else if (it.kind === 'func') {
        icon = 'f()';
        iconCls = 'icon-func';
      }
      const badges = [];
      if (it.isExport) badges.push('Экспорт');
      if (it.directive) badges.push(it.directive);
      const diffStat = state.compareMode === 'orig' ? null : (state.outlineDiffStats.get(it.line) || null);
      let diffBadgeHtml = '';
      if (diffStat) {
        const diffTxt = formatRangeDiffText(diffStat);
        const isAddOnly = diffStat.add > 0 && diffStat.mod === 0 && diffStat.del === 0;
        diffBadgeHtml = `<span class="outline-diff-badge ${isAddOnly ? 'is-add' : 'is-mod'}" title="Изменения внутри: ${diffTxt}">${diffTxt}</span>`;
        badges.push(`изм: ${diffTxt}`);
      }
      div.innerHTML =
        `<span class="item-icon ${iconCls}">${icon}</span><span class="outline-name">${escapeText(it.name)}</span>` +
        diffBadgeHtml +
        `<span class="item-badge">${it.line}</span>`;
      div.title = `${it.name} (стр. ${it.line})${badges.length ? ' - ' + badges.join(', ') : ''}`;
      div.addEventListener('click', () => actions.scrollToLine(it.line, { align: 'top', fromOutline: true }));
      el.sideList.appendChild(div);
    }
    return;
  }

  if (state.activeTab === 'dir') {
    if (!state.dirListing) {
      el.sideList.innerHTML = '<div class="empty-state">Каталог не загружен</div>';
      return;
    }
    const entries = (state.dirListing.entries || []).filter(
      (e) => !filter || e.name.toLowerCase().includes(filter)
    );
    if (entries.length === 0) {
      el.sideList.innerHTML = '<div class="empty-state">Пусто</div>';
      return;
    }
    for (const ent of entries) {
      const hl = ent.type === 'file' ? state.highlightedFiles.get(ent.path.toLowerCase()) || null : null;
      const badge = ent.type === 'file' ? renderStatusBadgeHtml(ent.path) : { cls: '', html: '' };
      const isActive = Boolean(state.file && state.file.filePath.toLowerCase() === ent.path.toLowerCase());
      const div = document.createElement('div');
      div.className = 'list-item' + badge.cls + (isActive ? ' active' : '');
      if (ent.type === 'file') div.dataset.itemPath = ent.path.toLowerCase();
      div.title = ent.path;
      const iconCls = ent.type === 'dir' ? 'icon-dir' : 'icon-bsl';
      const iconTxt = ent.type === 'dir' ? '[]' : '1С';
      div.innerHTML =
        `<span class="item-icon ${iconCls}">${iconTxt}</span><span>${escapeText(ent.name)}</span>` +
        badge.html;
      div.addEventListener('click', () => {
        if (ent.type === 'dir') actions.openDirectory(ent.path);
        else actions.openFile(ent.path, hl?.line || null);
      });
      el.sideList.appendChild(div);
    }
    if (state.dirListing.truncated) {
      const totalLabel = state.dirListing.totalEntries || `${state.dirListing.entries.length}+`;
      const more = document.createElement('div');
      more.className = 'load-more-bar';
      more.textContent = `Элементов: ${totalLabel} (показано ${state.dirListing.entries.length}) - Показать все`;
      more.addEventListener('click', () => actions.loadAllDirEntries());
      el.sideList.appendChild(more);
    }
  }
}

// Точечно обновляет активный элемент и его бейдж в списке Модули/Папка без перерисовки всего DOM
export function syncSidebarActiveFile(activeFilePath) {
  if (!el.sideList) return;
  const activeLow = String(activeFilePath || '').toLowerCase();
  const prevActive = el.sideList.querySelectorAll('.list-item.active');
  for (const node of prevActive) {
    if (node.dataset.itemPath !== activeLow) {
      node.classList.remove('active');
    }
  }
  if (!activeLow) return;
  const items = el.sideList.querySelectorAll('.list-item[data-item-path]');
  for (const node of items) {
    if (node.dataset.itemPath !== activeLow) continue;
    node.classList.add('active');
    node.classList.remove('is-changed', 'is-new');
    const oldBadge = node.querySelector('.changed-badge, .new-badge');
    if (oldBadge) oldBadge.remove();
    const badge = renderStatusBadgeHtml(activeLow);
    if (badge.cls) node.classList.add(badge.cls.trim());
    if (badge.html) node.insertAdjacentHTML('beforeend', badge.html);
    break;
  }
}
