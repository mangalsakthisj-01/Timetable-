'use strict';

const DB_NAME = 'privateDayDB';
const DB_VERSION = 1;
const VAULT_KEY = 'vault';
const PBKDF2_ITERATIONS = 310000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const $ = (id) => document.getElementById(id);
let db;
let cryptoKey = null;
let vaultEnvelope = null;
let plannerData = { tasks: [] };
let ownerName = 'Mangal';
let selectedDate = localISODate(new Date());
let viewDate = new Date();
let currentView = 'month';
let installPrompt = null;
let reminderInterval = null;
let toastTimeout = null;

function localISODate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
function parseISODate(value) {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function addDays(date, amount) {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  copy.setDate(copy.getDate() + amount);
  return copy;
}
function minutes(value) {
  const [h, m] = value.split(':').map(Number);
  return h * 60 + m;
}
function durationHours(task) {
  return Math.max(0, (minutes(task.end) - minutes(task.start)) / 60);
}
function formatTime(value) {
  return value;
}
function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
function showToast(message) {
  const node = $('toast');
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => node.classList.remove('show'), 2600);
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains('secure')) database.createObjectStore('secure');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function storeGet(key) {
  return new Promise((resolve, reject) => {
    const request = db.transaction('secure', 'readonly').objectStore('secure').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function storePut(key, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('secure', 'readwrite');
    tx.objectStore('secure').put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function deriveKey(pin, saltBytes) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {name:'PBKDF2', salt:saltBytes, iterations:PBKDF2_ITERATIONS, hash:'SHA-256'},
    material,
    {name:'AES-GCM', length:256},
    false,
    ['encrypt','decrypt']
  );
}
function bytesToBase64(bytes) {
  let binary = '';
  bytes.forEach(byte => binary += String.fromCharCode(byte));
  return btoa(binary);
}
function base64ToBytes(text) {
  const binary = atob(text);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}
async function createEnvelope(data, key, saltBytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const clear = encoder.encode(JSON.stringify(data));
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM', iv}, key, clear);
  return {version:1, kdf:'PBKDF2-SHA256', iterations:PBKDF2_ITERATIONS, salt:bytesToBase64(saltBytes), iv:bytesToBase64(iv), ciphertext:bytesToBase64(new Uint8Array(encrypted))};
}
async function decryptEnvelope(envelope, pin) {
  if (!envelope || envelope.version !== 1 || !envelope.salt || !envelope.iv || !envelope.ciphertext) throw new Error('This backup format is not supported.');
  const salt = base64ToBytes(envelope.salt);
  const key = await deriveKey(pin, salt);
  const clear = await crypto.subtle.decrypt({name:'AES-GCM', iv:base64ToBytes(envelope.iv)}, key, base64ToBytes(envelope.ciphertext));
  return {key, salt, data:JSON.parse(decoder.decode(clear))};
}
async function persistData() {
  if (!cryptoKey || !vaultEnvelope) throw new Error('Planner is locked.');
  const saltBytes = base64ToBytes(vaultEnvelope.salt);
  vaultEnvelope = await createEnvelope(plannerData, cryptoKey, saltBytes);
  await storePut(VAULT_KEY, vaultEnvelope);
}

function showAuth(mode) {
  $('authScreen').classList.remove('hidden');
  $('appShell').classList.add('hidden');
  $('mobileNav').classList.add('hidden');
  $('authForm').reset();
  $('ownerName').value = ownerName || 'Mangal';
  if (mode === 'setup') {
    $('authTitle').textContent = 'A calmer kind of planning.';
    $('authSubtitle').textContent = 'Create your private planner. Type 0112 as your PIN if you want to use the PIN you requested.';
    $('nameLabel').classList.remove('hidden');
    $('confirmLabel').classList.remove('hidden');
    $('pin').autocomplete = 'new-password';
    $('authSubmit').innerHTML = 'Create my private planner <span>↗</span>';
  } else {
    $('authTitle').textContent = `Welcome back, ${ownerName}.`;
    $('authSubtitle').textContent = 'Your encrypted schedule is waiting for you.';
    $('nameLabel').classList.add('hidden');
    $('confirmLabel').classList.add('hidden');
    $('pin').autocomplete = 'current-password';
    $('authSubmit').innerHTML = 'Unlock my planner <span>↗</span>';
  }
  $('pin').value = '';
  $('pinConfirm').value = '';
}

async function authenticate(event) {
  event.preventDefault();
  const pin = $('pin').value;
  if (pin.length < 4) return showToast('Use at least 4 characters for your PIN.');
  if (!/^\d+$/.test(pin)) return showToast('Use numbers only for this PIN.');
  const name = ($('ownerName').value || 'Mangal').trim().slice(0, 32) || 'Mangal';
  if (!vaultEnvelope) {
    if (pin !== $('pinConfirm').value) return showToast('The PINs do not match.');
    ownerName = name;
    localStorage.setItem('privateDayOwner', ownerName);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    cryptoKey = await deriveKey(pin, salt);
    plannerData = {tasks:[], createdAt:new Date().toISOString(), schema:1};
    vaultEnvelope = await createEnvelope(plannerData, cryptoKey, salt);
    await storePut(VAULT_KEY, vaultEnvelope);
    showToast('Your private planner is ready.');
    unlockApp();
    return;
  }
  try {
    const result = await decryptEnvelope(vaultEnvelope, pin);
    cryptoKey = result.key;
    plannerData = result.data;
    ownerName = localStorage.getItem('privateDayOwner') || 'Mangal';
    if (!Array.isArray(plannerData.tasks)) plannerData.tasks = [];
    unlockApp();
  } catch (error) {
    $('pin').value = '';
    showToast('Incorrect PIN. Your planner is still locked.');
  }
}

function unlockApp() {
  $('authScreen').classList.add('hidden');
  $('appShell').classList.remove('hidden');
  $('mobileNav').classList.remove('hidden');
  $('sidebarName').textContent = ownerName;
  $('avatarInitial').textContent = ownerName.charAt(0).toUpperCase();
  $('topAvatar').textContent = ownerName.charAt(0).toUpperCase();
  $('greeting').textContent = `Make today count, ${ownerName}.`;
  $('todayKicker').textContent = new Intl.DateTimeFormat('en', {weekday:'long', month:'long', day:'numeric'}).format(new Date()).toUpperCase();
  if (!$('dayPicker').value) $('dayPicker').value = selectedDate;
  renderAll();
  startReminderChecks();
}
function lockApp() {
  cryptoKey = null;
  plannerData = {tasks:[]};
  vaultEnvelope = null;
  if (reminderInterval) clearInterval(reminderInterval);
  reminderInterval = null;
  loadVaultAndShowLogin();
}
async function loadVaultAndShowLogin() {
  vaultEnvelope = await storeGet(VAULT_KEY);
  ownerName = localStorage.getItem('privateDayOwner') || 'Mangal';
  showAuth(vaultEnvelope ? 'login' : 'setup');
}

function taskSort(a, b) { return a.start.localeCompare(b.start) || a.title.localeCompare(b.title); }
function tasksForDate(date) { return plannerData.tasks.filter(task => task.date === date).sort(taskSort); }
function monthTasks(year, month) { return plannerData.tasks.filter(task => { const d = parseISODate(task.date); return d.getFullYear() === year && d.getMonth() === month; }); }
function taskOverlaps(date, start, end, ignoreId) {
  const startM = minutes(start), endM = minutes(end);
  return tasksForDate(date).some(task => task.id !== ignoreId && startM < minutes(task.end) && endM > minutes(task.start));
}
function renderAll() {
  renderMonth();
  renderSelectedPreview();
  renderDay();
  renderInsights();
  updateNotificationStatus();
}
function setView(view) {
  currentView = view;
  ['month','day','insights','settings'].forEach(name => $(name+'View').classList.toggle('hidden', name !== view));
  document.querySelectorAll('[data-view]').forEach(button => button.classList.toggle('active', button.dataset.view === view));
  if (view === 'day') renderDay();
  if (view === 'insights') renderInsights();
  window.scrollTo({top:0, behavior:'smooth'});
}

function renderMonth() {
  const year = viewDate.getFullYear(), month = viewDate.getMonth();
  $('monthLabel').textContent = new Intl.DateTimeFormat('en', {month:'long',year:'numeric'}).format(viewDate);
  const first = new Date(year, month, 1);
  const mondayOffset = (first.getDay() + 6) % 7;
  const gridStart = addDays(first, -mondayOffset);
  const today = localISODate(new Date());
  const grid = $('calendarGrid');
  grid.innerHTML = '';
  for (let i=0;i<42;i++) {
    const date = addDays(gridStart, i);
    const iso = localISODate(date);
    const tasks = tasksForDate(iso);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'day-cell' + (date.getMonth() !== month ? ' muted-day' : '') + (iso === today ? ' today' : '') + (iso === selectedDate ? ' selected' : '');
    button.setAttribute('aria-label', `${iso}, ${tasks.length} activities`);
    const dots = tasks.slice(0,3).map(task => `<i class="${task.done?'done':''}"></i>`).join('');
    button.innerHTML = `<span class="day-number">${date.getDate()}</span><span class="day-dots">${dots}</span>`;
    button.addEventListener('click', () => {
      selectedDate = iso;
      if (date.getMonth() !== viewDate.getMonth()) viewDate = new Date(date.getFullYear(), date.getMonth(), 1);
      $('dayPicker').value = selectedDate;
      renderMonth(); renderSelectedPreview();
    });
    grid.appendChild(button);
  }
  const tasks = monthTasks(year, month);
  const hours = tasks.reduce((sum, task) => sum + durationHours(task), 0);
  $('monthHours').textContent = `${hours.toFixed(hours % 1 ? 1 : 0)}h`;
  $('miniBars').innerHTML = Array.from({length:12}, (_,i) => {
    const day = Math.floor((i+1)*new Date(year,month+1,0).getDate()/12) + 1;
    const count = tasks.filter(task => parseISODate(task.date).getDate() <= day && parseISODate(task.date).getDate() > (i?Math.floor(i*new Date(year,month+1,0).getDate()/12):0)).length;
    return `<i style="height:${Math.max(4,Math.min(100,10+count*12))}%"></i>`;
  }).join('');
}
function renderSelectedPreview() {
  const date = parseISODate(selectedDate);
  $('selectedDateTitle').textContent = new Intl.DateTimeFormat('en', {weekday:'long', month:'long', day:'numeric'}).format(date);
  const tasks = tasksForDate(selectedDate);
  const container = $('selectedPreview');
  if (!tasks.length) {
    container.innerHTML = `<div class="preview-empty">Nothing planned yet. Leave room for rest, or add your first slot.</div>`;
    return;
  }
  container.innerHTML = tasks.slice(0,4).map(task => previewItemHTML(task)).join('');
  bindPreviewButtons(container);
}
function previewItemHTML(task) {
  return `<div class="preview-item"><span class="time-badge">${escapeHTML(task.start)} – ${escapeHTML(task.end)}</span><div class="preview-item-main"><strong>${escapeHTML(task.title)}</strong><small>${escapeHTML(task.category)}${task.reminder==='on'?' · Reminder on':''}</small></div><button class="complete-toggle ${task.done?'is-done':''}" data-complete="${escapeHTML(task.id)}" aria-label="${task.done?'Mark not done':'Mark done'}">${task.done?'✓':'○'}</button></div>`;
}
function bindPreviewButtons(container) {
  container.querySelectorAll('[data-complete]').forEach(button => button.addEventListener('click', async () => {
    const task = plannerData.tasks.find(item => item.id === button.dataset.complete);
    if (!task) return;
    task.done = !task.done;
    await persistData(); renderAll();
    showToast(task.done ? 'Marked complete.' : 'Moved back to planned.');
  }));
}
function renderDay() {
  const date = parseISODate(selectedDate);
  $('dayPicker').value = selectedDate;
  $('dayTitle').textContent = new Intl.DateTimeFormat('en', {weekday:'long', month:'long', day:'numeric'}).format(date);
  $('daySubtitle').textContent = date.toDateString() === new Date().toDateString() ? 'Today is yours to shape.' : 'A clear view of every hour.';
  const tasks = tasksForDate(selectedDate);
  const plannedMinutes = tasks.reduce((sum, task) => sum + minutes(task.end)-minutes(task.start),0);
  const doneCount = tasks.filter(task => task.done).length;
  $('dayPlannedHours').textContent = `${(plannedMinutes/60).toFixed(plannedMinutes%60?1:0)}h`;
  $('dayDoneCount').textContent = String(doneCount);
  $('dayFreeHours').textContent = `${Math.max(0,24-plannedMinutes/60).toFixed(plannedMinutes%60?1:0)}h`;
  const timeline = $('timeline');
  timeline.innerHTML = '';
  for (let hour=0; hour<24; hour++) {
    const row = document.createElement('div');
    row.className = 'hour-row';
    const hourTasks = tasks.filter(task => Math.floor(minutes(task.start)/60) === hour);
    row.innerHTML = `<div class="hour-label">${String(hour).padStart(2,'0')}:00</div><div class="hour-content">${hourTasks.length ? hourTasks.map(task => {
      const cat = task.category.toLowerCase().replace(/[^a-z]/g,'');
      return `<button class="timeline-task cat-${cat} ${task.done?'is-done':''}" data-edit="${escapeHTML(task.id)}"><span class="task-clock">${escapeHTML(task.start)} – ${escapeHTML(task.end)}</span><span><strong>${escapeHTML(task.title)}${task.done?' ✓':''}</strong><small>${escapeHTML(task.category)}${task.reminder==='on'?' · Reminder on':''}${task.priority==='high'?' · High priority':''}</small></span></button>`;
    }).join('') : '<div class="empty-hour"></div>'}</div>`;
    timeline.appendChild(row);
  }
  timeline.querySelectorAll('[data-edit]').forEach(button => button.addEventListener('click', () => openTaskDialog(button.dataset.edit)));
}
function renderInsights() {
  const tasks = monthTasks(viewDate.getFullYear(), viewDate.getMonth());
  const totalHours = tasks.reduce((sum, task) => sum+durationHours(task),0);
  const done = tasks.filter(task => task.done).length;
  const reminders = tasks.filter(task => task.reminder==='on' && !task.done).length;
  const groups = {};
  tasks.forEach(task => groups[task.category] = (groups[task.category]||0)+durationHours(task));
  const sorted = Object.entries(groups).sort((a,b)=>b[1]-a[1]);
  $('insightHours').textContent = `${totalHours.toFixed(totalHours%1?1:0)}h`;
  $('insightDone').textContent = String(done);
  $('insightReminders').textContent = String(reminders);
  $('insightCategory').textContent = sorted[0]?.[0] || '—';
  const max = Math.max(1, ...sorted.map(item=>item[1]));
  $('categoryBreakdown').innerHTML = sorted.length ? sorted.map(([category,hours]) => `<div class="category-line"><span>${escapeHTML(category)}</span><div class="bar-track"><div class="bar-fill" style="width:${hours/max*100}%"></div></div><b>${hours.toFixed(hours%1?1:0)}h</b></div>`).join('') : '<p class="muted small-text">Add activities to see your time breakdown.</p>';
}

function openTaskDialog(taskId=null) {
  const task = taskId ? plannerData.tasks.find(item=>item.id===taskId) : null;
  $('taskForm').reset();
  $('taskId').value = task?.id || '';
  $('dialogTitle').textContent = task ? 'Edit your slot' : 'Create a slot';
  $('taskTitle').value = task?.title || '';
  $('taskDate').value = task?.date || selectedDate;
  $('taskCategory').value = task?.category || 'Personal';
  $('taskStart').value = task?.start || '09:00';
  $('taskEnd').value = task?.end || '10:00';
  $('taskPriority').value = task?.priority || 'normal';
  $('taskReminder').value = task?.reminder || 'on';
  $('taskNote').value = task?.note || '';
  $('deleteTask').classList.toggle('hidden', !task);
  $('overlapWarning').classList.add('hidden');
  $('taskDialog').showModal();
  setTimeout(() => $('taskTitle').focus(), 100);
}
function checkOverlapWarning() {
  const date = $('taskDate').value, start = $('taskStart').value, end = $('taskEnd').value;
  if (!date || !start || !end || end <= start) return $('overlapWarning').classList.add('hidden');
  $('overlapWarning').classList.toggle('hidden', !taskOverlaps(date,start,end,$('taskId').value));
}
async function saveTask(event) {
  event.preventDefault();
  const id = $('taskId').value;
  const task = {
    id: id || crypto.randomUUID(),
    title: $('taskTitle').value.trim(), date: $('taskDate').value,
    category: $('taskCategory').value, start: $('taskStart').value, end: $('taskEnd').value,
    priority: $('taskPriority').value, reminder: $('taskReminder').value,
    note: $('taskNote').value.trim(), done: id ? !!plannerData.tasks.find(item=>item.id===id)?.done : false,
    notifiedAt: id ? (plannerData.tasks.find(item=>item.id===id)?.notifiedAt || null) : null
  };
  if (!task.title || !task.date || !task.start || !task.end) return showToast('Please complete the title, date and time.');
  if (task.end <= task.start) return showToast('End time must be later than start time.');
  if (taskOverlaps(task.date,task.start,task.end,id)) {
    $('overlapWarning').classList.remove('hidden');
    showToast('This slot overlaps another activity.');
    return;
  }
  if (id) plannerData.tasks = plannerData.tasks.map(item=>item.id===id?task:item);
  else plannerData.tasks.push(task);
  await persistData();
  selectedDate = task.date;
  viewDate = new Date(parseISODate(task.date).getFullYear(),parseISODate(task.date).getMonth(),1);
  $('dayPicker').value = selectedDate;
  $('taskDialog').close();
  renderAll();
  showToast(id ? 'Your slot has been updated.' : 'Your new slot is saved.');
}
async function deleteCurrentTask() {
  const id = $('taskId').value;
  if (!id || !confirm('Delete this activity from your planner?')) return;
  plannerData.tasks = plannerData.tasks.filter(task=>task.id!==id);
  await persistData();
  $('taskDialog').close();
  renderAll();
  showToast('Activity deleted.');
}

async function enableNotifications() {
  if (!('Notification' in window)) return showToast('This browser does not support notifications.');
  if (!window.isSecureContext) return showToast('Notifications need a secure HTTPS website.');
  const permission = await Notification.requestPermission();
  updateNotificationStatus();
  if (permission === 'granted') {
    showToast('Notifications enabled. Keep the planner open for reminders.');
    scheduleDueReminders();
  } else showToast('Notifications were not enabled. You can change this in browser settings.');
}
function updateNotificationStatus() {
  let status = 'Permission not requested';
  if (!('Notification' in window)) status = 'Not supported by this browser';
  else if (Notification.permission === 'granted') status = 'Notifications are enabled';
  else if (Notification.permission === 'denied') status = 'Blocked in browser settings';
  $('notifyStatus').textContent = status;
  $('notifyBtn').title = status;
  $('settingsNotify').textContent = Notification.permission === 'granted' ? 'Notifications enabled' : 'Enable notifications';
}
async function sendPrivateNotification() {
  const title = 'Private Day reminder';
  const options = {body:'A planned time slot is starting. Open your planner to view it.', icon:'./icon.svg', badge:'./icon.svg', tag:'private-day-reminder', renotify:false, data:{url:'./'}};
  try {
    const registration = await navigator.serviceWorker?.ready;
    if (registration?.showNotification) await registration.showNotification(title, options);
    else new Notification(title, options);
  } catch (error) {
    try { new Notification(title, options); } catch (_) { /* permission can change */ }
  }
}
async function scheduleDueReminders() {
  if (!cryptoKey || !plannerData.tasks || !('Notification' in window) || Notification.permission !== 'granted') return;
  const now = new Date();
  const today = localISODate(now);
  let changed = false;
  for (const task of plannerData.tasks) {
    if (task.date !== today || task.reminder !== 'on' || task.done) continue;
    const [hour, minute] = task.start.split(':').map(Number);
    const due = new Date(now.getFullYear(),now.getMonth(),now.getDate(),hour,minute,0,0);
    const age = now - due;
    const stamp = `${task.date}T${task.start}`;
    if (age >= 0 && age < 6*60*1000 && task.notifiedAt !== stamp) {
      task.notifiedAt = stamp;
      changed = true;
      await sendPrivateNotification();
    }
  }
  if (changed) await persistData();
}
function startReminderChecks() {
  if (reminderInterval) clearInterval(reminderInterval);
  scheduleDueReminders();
  reminderInterval = setInterval(scheduleDueReminders, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleDueReminders(); });
}

function exportBackup() {
  const file = new Blob([JSON.stringify({app:'Private Day',version:1,exportedAt:new Date().toISOString(),vault:vaultEnvelope},null,2)], {type:'application/json'});
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url; link.download = `private-day-encrypted-backup-${localISODate(new Date())}.json`;
  document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
  showToast('Encrypted backup exported. Keep it somewhere private.');
}
async function importBackup(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    const envelope = parsed.vault || parsed;
    const pin = prompt('Enter the PIN used when this backup was created:');
    if (!pin) return;
    const result = await decryptEnvelope(envelope,pin);
    if (!Array.isArray(result.data.tasks)) throw new Error('Backup has no planner data.');
    if (!confirm('Restore this backup? It will replace the planner currently saved in this browser.')) return;
    await storePut(VAULT_KEY,envelope);
    vaultEnvelope = envelope; cryptoKey=result.key; plannerData=result.data;
    renderAll(); showToast('Encrypted backup restored.');
  } catch (error) {
    showToast('Could not restore. Check the file and its PIN.');
  } finally { event.target.value=''; }
}

function setupInstall() {
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('./sw.js').catch(()=>{});
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault(); installPrompt = event;
    $('installBtn').disabled = false;
    $('installHint').textContent = 'Your phone is ready to install this planner.';
  });
  $('installBtn').addEventListener('click', async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
    $('installBtn').disabled = true;
    $('installHint').textContent = 'Check your home screen for Private Day.';
  });
}

function wireEvents() {
  $('authForm').addEventListener('submit', authenticate);
  $('prevMonth').addEventListener('click',()=>{viewDate=new Date(viewDate.getFullYear(),viewDate.getMonth()-1,1);renderMonth();renderInsights();});
  $('nextMonth').addEventListener('click',()=>{viewDate=new Date(viewDate.getFullYear(),viewDate.getMonth()+1,1);renderMonth();renderInsights();});
  $('goToday').addEventListener('click',()=>{const today=new Date();viewDate=new Date(today.getFullYear(),today.getMonth(),1);selectedDate=localISODate(today);$('dayPicker').value=selectedDate;renderAll();});
  $('addTaskMonth').addEventListener('click',()=>openTaskDialog());
  $('addTaskDay').addEventListener('click',()=>openTaskDialog());
  $('openSelectedDay').addEventListener('click',()=>{setView('day');renderDay();});
  $('dayPicker').addEventListener('change',()=>{selectedDate=$('dayPicker').value||localISODate(new Date());const d=parseISODate(selectedDate);viewDate=new Date(d.getFullYear(),d.getMonth(),1);renderAll();});
  document.querySelectorAll('[data-view]').forEach(button=>button.addEventListener('click',()=>setView(button.dataset.view)));
  $('lockBtn').addEventListener('click',lockApp); $('lockBtnSettings').addEventListener('click',lockApp);
  $('notifyBtn').addEventListener('click',enableNotifications); $('settingsNotify').addEventListener('click',enableNotifications);
  $('taskForm').addEventListener('submit',saveTask); $('deleteTask').addEventListener('click',deleteCurrentTask);
  document.querySelectorAll('.close-dialog').forEach(button=>button.addEventListener('click',()=>$('taskDialog').close()));
  ['taskDate','taskStart','taskEnd'].forEach(id=>$(id).addEventListener('change',checkOverlapWarning));
  $('exportBackup').addEventListener('click',exportBackup); $('importBackup').addEventListener('change',importBackup);
  $('taskDialog').addEventListener('click',event=>{if(event.target===$('taskDialog')) $('taskDialog').close();});
}

async function init() {
  if (!window.crypto?.subtle || !window.indexedDB) {
    $('authTitle').textContent = 'This browser needs an update.';
    $('authSubtitle').textContent = 'Private Day needs a modern browser with Web Crypto and local database support.';
    $('authForm').classList.add('hidden');
    return;
  }
  try {
    db = await openDatabase();
    ownerName = localStorage.getItem('privateDayOwner') || 'Mangal';
    vaultEnvelope = await storeGet(VAULT_KEY);
    showAuth(vaultEnvelope ? 'login' : 'setup');
    setupInstall();
    wireEvents();
    if (localStorage.getItem('privateDayInstallHintShown') !== 'yes' && !window.matchMedia('(display-mode: standalone)').matches) {
      $('installHint').textContent = 'On Android Chrome: ⋮ menu → Add to Home screen / Install app.';
      localStorage.setItem('privateDayInstallHintShown','yes');
    }
  } catch (error) {
    showToast('Could not open secure local storage in this browser.');
  }
}

init();
