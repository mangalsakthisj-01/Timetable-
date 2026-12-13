from __future__ import annotations

import calendar
import hashlib
import hmac
import json
import os
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo, available_timezones

import streamlit as st

from planner_core import decrypt_plan, encrypt_plan, make_slot, new_plan, overlaps, validate_plan
from storage import SupabaseVault, VaultError

st.set_page_config(page_title="Private Day Planner", page_icon="🗓️", layout="wide", initial_sidebar_state="expanded")

st.markdown("""
<style>
    .block-container {padding-top: 1.5rem; padding-bottom: 3rem; max-width: 1500px;}
    [data-testid="stMetric"] {background: rgba(120,120,120,.06); padding: 14px; border-radius: 12px;}
    .small-muted {color: #8b8b8b; font-size: .88rem;}
    div[data-testid="stExpander"] {border-radius: 12px;}
</style>
""", unsafe_allow_html=True)


def cfg(name: str, default: str = "") -> str:
    try:
        value = st.secrets.get(name, default)
    except Exception:
        value = os.getenv(name, default)
    return str(value or default)


def password_matches(candidate: str) -> bool:
    salt = cfg("APP_PASSWORD_SALT")
    expected = cfg("APP_PASSWORD_HASH")
    if not salt or not expected:
        return False
    actual = hashlib.scrypt(candidate.encode("utf-8"), salt=bytes.fromhex(salt), n=2**14, r=8, p=1).hex()
    return hmac.compare_digest(actual, expected)


def get_vault() -> SupabaseVault:
    url, key = cfg("SUPABASE_URL"), cfg("SUPABASE_SERVICE_ROLE_KEY")
    if not url or not key:
        raise VaultError("Supabase is not configured. Follow the setup guide and add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to Streamlit Secrets.")
    return SupabaseVault(url, key)


def save_plan(plan: dict) -> None:
    key = cfg("FERNET_KEY")
    if not key:
        raise VaultError("FERNET_KEY is missing from Streamlit Secrets.")
    ciphertext = encrypt_plan(plan, key)
    get_vault().save_ciphertext(ciphertext)
    st.session_state.plan = validate_plan(plan)
    st.session_state.last_saved = datetime.now().strftime("%H:%M:%S")


def load_plan() -> dict:
    key = cfg("FERNET_KEY")
    if not key:
        raise VaultError("FERNET_KEY is missing from Streamlit Secrets.")
    token = get_vault().load_ciphertext()
    if token is None:
        plan = new_plan()
        plan["timezone"] = cfg("APP_TIMEZONE", "Asia/Kolkata")
        save_plan(plan)
        return plan
    return decrypt_plan(token, key)


def require_login() -> bool:
    if st.session_state.get("authenticated"):
        return True
    st.title("🔐 Private Day Planner")
    st.write("A personal timetable space. Sign in with your owner password.")
    with st.form("login_form"):
        password = st.text_input("Owner password", type="password")
        submitted = st.form_submit_button("Unlock planner", type="primary", use_container_width=True)
    if submitted:
        if password_matches(password):
            st.session_state.authenticated = True
            st.rerun()
        else:
            st.error("Incorrect password, or the password hash is not configured correctly.")
    st.caption("Your plan is encrypted before it is sent to the database. The app never stores the plain-text plan in Supabase.")
    return False


def jump_to_day(day: date) -> None:
    st.session_state.selected_date = day
    st.session_state.workspace = "Daily timetable"


def slots_for_day(plan: dict, day: date) -> list[dict]:
    return sorted([s for s in plan["slots"] if s["date"] == day.isoformat()], key=lambda s: s["start_time"])


def persist_mutation(mutator) -> None:
    plan = st.session_state.plan
    mutator(plan)
    plan = validate_plan(plan)
    try:
        save_plan(plan)
        st.toast("Saved securely", icon="🔒")
    except Exception as exc:
        st.error(str(exc))


if not require_login():
    st.stop()

if "plan" not in st.session_state:
    try:
        with st.spinner("Unlocking encrypted planner..."):
            st.session_state.plan = load_plan()
    except Exception as exc:
        st.error(str(exc))
        st.info("Check the deployment steps in README.md, especially the Supabase SQL setup and Streamlit Secrets.")
        st.stop()

plan = st.session_state.plan

with st.sidebar:
    st.title("🗓️ Day Planner")
    page = st.radio("Workspace", ["Month overview", "Daily timetable", "Find & review", "Privacy & backup"], label_visibility="collapsed", key="workspace")
    st.divider()
    st.caption("🔒 Encrypted cloud vault")
    st.caption(f"Timezone: {plan['timezone']}")
    if st.button("Lock planner", use_container_width=True):
        st.session_state.authenticated = False
        st.session_state.pop("plan", None)
        st.rerun()

if page == "Month overview":
    st.title("Your month, at a glance")
    st.caption("A full 24-hour day, planned date by date. Select any day to open its timetable.")
    anchor = st.date_input("Choose a month", value=date.today(), key="month_anchor")
    year, month = anchor.year, anchor.month
    month_slots = [s for s in plan["slots"] if date.fromisoformat(s["date"]).year == year and date.fromisoformat(s["date"]).month == month]
    completed = sum(1 for s in month_slots if s["completed"])
    reminders = sum(1 for s in month_slots if s["reminder_enabled"])
    c1, c2, c3, c4 = st.columns(4)
    c1.metric("Planned slots", len(month_slots))
    c2.metric("Completed", completed)
    c3.metric("Reminders on", reminders)
    c4.metric("Completion", f"{(completed / len(month_slots) * 100):.0f}%" if month_slots else "0%")
    st.progress(completed / len(month_slots) if month_slots else 0.0)
    st.subheader(calendar.month_name[month] + f" {year}")
    headers = st.columns(7)
    for col, label in zip(headers, ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]):
        col.markdown(f"**{label}**")
    for week in calendar.monthcalendar(year, month):
        cols = st.columns(7)
        for col, day_num in zip(cols, week):
            if day_num == 0:
                col.write(" ")
                continue
            d = date(year, month, day_num)
            day_slots = slots_for_day(plan, d)
            done = sum(1 for s in day_slots if s["completed"])
            col.markdown(f"**{day_num}**")
            col.caption(f"{len(day_slots)} slots · {done} done")
            col.button("Open day", key=f"open_{d.isoformat()}", use_container_width=True, on_click=jump_to_day, args=(d,))
    st.divider()
    st.subheader("Monthly focus")
    categories = {}
    for s in month_slots:
        categories[s["category"]] = categories.get(s["category"], 0) + 1
    if categories:
        st.dataframe([{"Category": k, "Slots": v} for k, v in sorted(categories.items())], hide_index=True, use_container_width=True)
    else:
        st.info("No slots this month yet. Open Daily timetable to add your first activity.")

elif page == "Daily timetable":
    st.title("Daily timetable")
    chosen = st.date_input("Select date", value=st.session_state.get("selected_date", date.today()), key="daily_date")
    day_slots = slots_for_day(plan, chosen)
    complete_count = sum(1 for s in day_slots if s["completed"])
    a, b, c = st.columns(3)
    a.metric("Slots", len(day_slots))
    b.metric("Completed", complete_count)
    c.metric("Remaining", len(day_slots) - complete_count)
    st.caption("Use 24-hour time. Slots cannot cross midnight; split an overnight activity into two slots.")

    with st.expander("＋ Add a new time slot", expanded=(len(day_slots) == 0)):
        with st.form("add_slot", clear_on_submit=True):
            title = st.text_input("Activity / task name", placeholder="Deep work, class, gym, break...")
            x1, x2, x3 = st.columns(3)
            start = x1.time_input("Start time", value=time(9, 0), step=timedelta(minutes=5))
            end = x2.time_input("End time", value=time(10, 0), step=timedelta(minutes=5))
            category = x3.selectbox("Category", ["Study", "Work", "Health", "Personal", "Break", "Travel", "Other"])
            y1, y2 = st.columns(2)
            priority = y1.selectbox("Priority", ["Low", "Medium", "High"])
            reminder = y2.checkbox("Enable reminder for this slot", value=True)
            notes = st.text_area("Notes (optional)", placeholder="What should you remember for this task?")
            add = st.form_submit_button("Add to timetable", type="primary", use_container_width=True)
        if add:
            try:
                slot = make_slot(chosen, start, end, title, category, priority, notes, reminder)
                conflicts = [s for s in day_slots if overlaps(slot, s)]
                def add_mutation(p):
                    p["slots"].append(slot)
                persist_mutation(add_mutation)
                if conflicts:
                    st.warning("This slot overlaps an existing slot. The new slot was saved; review the timeline below.")
                st.rerun()
            except ValueError as exc:
                st.error(str(exc))

    st.subheader("24-hour timeline")
    if not day_slots:
        st.info("This day is empty. Add activities above, from midnight to 23:59.")
    else:
        for slot in day_slots:
            start_t = time.fromisoformat(slot["start_time"])
            end_t = time.fromisoformat(slot["end_time"])
            minutes = int((datetime.combine(chosen, end_t) - datetime.combine(chosen, start_t)).total_seconds() // 60)
            status = "✅" if slot["completed"] else "⏳"
            reminder_mark = "🔔" if slot["reminder_enabled"] else "🔕"
            with st.expander(f"{status} {slot['start_time']}–{slot['end_time']}  |  {slot['title']}  {reminder_mark}", expanded=False):
                st.write(f"**Category:** {slot['category']}  ·  **Priority:** {slot['priority']}  ·  **Duration:** {minutes // 60}h {minutes % 60}m")
                if slot["notes"]:
                    st.write(slot["notes"])
                f1, f2, f3 = st.columns([1, 1, 1])
                mark_done = f1.checkbox("Completed", value=slot["completed"], key=f"done_{slot['id']}")
                reminder_on = f2.toggle("Reminder", value=slot["reminder_enabled"], key=f"rem_{slot['id']}")
                if mark_done != slot["completed"] or reminder_on != slot["reminder_enabled"]:
                    def update_flags(p, sid=slot["id"], done=mark_done, rem=reminder_on):
                        for s in p["slots"]:
                            if s["id"] == sid:
                                s["completed"] = done
                                s["reminder_enabled"] = rem
                    persist_mutation(update_flags)
                    st.rerun()
                with st.form(f"edit_{slot['id']}"):
                    new_title = st.text_input("Title", value=slot["title"])
                    e1, e2, e3 = st.columns(3)
                    new_start = e1.time_input("Start", value=start_t, key=f"es_{slot['id']}")
                    new_end = e2.time_input("End", value=end_t, key=f"ee_{slot['id']}")
                    new_category = e3.selectbox("Category", ["Study", "Work", "Health", "Personal", "Break", "Travel", "Other"], index=["Study", "Work", "Health", "Personal", "Break", "Travel", "Other"].index(slot["category"]) if slot["category"] in ["Study", "Work", "Health", "Personal", "Break", "Travel", "Other"] else 6)
                    new_priority = st.selectbox("Priority", ["Low", "Medium", "High"], index=["Low", "Medium", "High"].index(slot["priority"]) if slot["priority"] in ["Low", "Medium", "High"] else 1)
                    new_notes = st.text_area("Notes", value=slot["notes"])
                    save_edit = st.form_submit_button("Save changes")
                if save_edit:
                    try:
                        edited = make_slot(chosen, new_start, new_end, new_title, new_category, new_priority, new_notes, reminder_on)
                        edited["id"] = slot["id"]
                        edited["completed"] = mark_done
                        conflict = any(s["id"] != slot["id"] and overlaps(edited, s) for s in day_slots)
                        def edit_mutation(p):
                            p["slots"] = [edited if s["id"] == slot["id"] else s for s in p["slots"]]
                        persist_mutation(edit_mutation)
                        if conflict:
                            st.warning("Updated slot overlaps another activity.")
                        st.rerun()
                    except ValueError as exc:
                        st.error(str(exc))
                if f3.button("Delete slot", key=f"del_{slot['id']}", type="secondary"):
                    persist_mutation(lambda p, sid=slot["id"]: p.update(slots=[s for s in p["slots"] if s["id"] != sid]))
                    st.rerun()

    st.subheader("24-hour coverage")
    hour_rows = []
    for hour in range(24):
        bucket_start = time(hour, 0)
        bucket_end = time(hour + 1, 0) if hour < 23 else time(23, 59, 59)
        active = []
        for item in day_slots:
            item_start = time.fromisoformat(item["start_time"])
            item_end = time.fromisoformat(item["end_time"])
            if item_start < bucket_end and item_end > bucket_start:
                label = f"{item['start_time']}–{item['end_time']} · {item['title']}"
                if item["completed"]:
                    label = "✓ " + label
                active.append(label)
        hour_rows.append({
            "Hour": f"{hour:02d}:00–{(hour + 1) % 24:02d}:00",
            "Plan": "  |  ".join(active) if active else "Free / unplanned",
        })
    st.dataframe(hour_rows, hide_index=True, use_container_width=True, height=530)

    with st.expander("Duplicate this day to another date"):
        target = st.date_input("Copy slots to", value=chosen + timedelta(days=1), key="copy_target")
        if st.button("Duplicate all slots", disabled=not day_slots):
            if target == chosen:
                st.warning("Choose a different date.")
            else:
                copies = []
                for item in day_slots:
                    copied = dict(item)
                    import uuid
                    copied["id"] = str(uuid.uuid4())
                    copied["date"] = target.isoformat()
                    copied["completed"] = False
                    copies.append(copied)
                persist_mutation(lambda p: p["slots"].extend(copies))
                st.success(f"Copied {len(copies)} slots to {target.isoformat()}.")
                st.rerun()

elif page == "Find & review":
    st.title("Find & review your activities")
    query = st.text_input("Search by title, notes, or category")
    status = st.selectbox("Completion", ["All", "Pending", "Completed"])
    cat_options = ["All"] + sorted({s["category"] for s in plan["slots"]})
    category = st.selectbox("Category", cat_options)
    results = []
    for s in plan["slots"]:
        text = f"{s['title']} {s['notes']} {s['category']}".casefold()
        if query.casefold() not in text:
            continue
        if status == "Pending" and s["completed"]:
            continue
        if status == "Completed" and not s["completed"]:
            continue
        if category != "All" and s["category"] != category:
            continue
        results.append(s)
    results.sort(key=lambda s: (s["date"], s["start_time"]))
    st.caption(f"{len(results)} matching slot(s)")
    if results:
        st.dataframe([{
            "Date": s["date"], "Time": f"{s['start_time']}–{s['end_time']}", "Activity": s["title"],
            "Category": s["category"], "Priority": s["priority"], "Status": "Completed" if s["completed"] else "Pending",
            "Reminder": "On" if s["reminder_enabled"] else "Off",
        } for s in results], hide_index=True, use_container_width=True)
    else:
        st.info("No activities match these filters.")

else:
    st.title("Privacy, reminders & backup")
    st.subheader("Privacy controls")
    st.write("Your planner content is encrypted in your browser-facing app process before it is written to Supabase. Supabase stores ciphertext, not readable task names or notes.")
    st.warning("This is encryption at rest, not a zero-knowledge system. The Streamlit app and GitHub Actions worker hold the encryption key in their protected secrets and can decrypt the plan while processing it. Use a private GitHub repository and never commit secrets.toml.")
    st.subheader("Timezone")
    current_tz = plan["timezone"]
    tz_list = sorted(available_timezones())
    if current_tz not in tz_list:
        tz_list.append(current_tz)
    new_tz = st.selectbox("Your local timezone", tz_list, index=tz_list.index(current_tz))
    if st.button("Save timezone"):
        persist_mutation(lambda p: p.update(timezone=new_tz))
        st.rerun()
    st.subheader("Notification privacy")
    include_titles = st.checkbox("Include activity titles in Telegram reminders", value=plan.get("notification_include_titles", False), help="Off by default. When off, Telegram receives only a generic reminder, not the task name or notes.")
    if st.button("Save notification preference"):
        persist_mutation(lambda p: p.update(notification_include_titles=include_titles))
        st.rerun()
    st.caption("Reminder delivery is checked by GitHub Actions approximately every 5 minutes. A reminder is sent only when that slot's Reminder switch is on.")
    st.subheader("Encrypted backup")
    key = cfg("FERNET_KEY")
    try:
        backup = encrypt_plan(plan, key).encode("utf-8")
        st.download_button("Download encrypted backup", data=backup, file_name=f"private-planner-backup-{date.today().isoformat()}.enc", mime="application/octet-stream", use_container_width=True)
    except Exception as exc:
        st.error(f"Backup unavailable: {exc}")
    uploaded = st.file_uploader("Restore from an encrypted .enc backup", type=None, help="This file can only be opened with the same FERNET_KEY.")
    if uploaded is not None:
        st.warning("Restoring replaces the current planner data. Download a backup of the current plan first.")
        if st.button("Restore uploaded backup", type="primary"):
            try:
                restored = decrypt_plan(uploaded.getvalue().decode("ascii").strip(), key)
                save_plan(restored)
                st.success("Backup restored.")
                st.rerun()
            except Exception as exc:
                st.error(f"Restore failed: {exc}")
    st.subheader("Account security")
    st.write("Use a unique owner password. Keep your encryption key safe: losing it means the encrypted plan and backups cannot be recovered.")
    if st.session_state.get("last_saved"):
        st.caption(f"Last save completed at {st.session_state.last_saved}.")

st.divider()
st.caption("Private Day Planner · Keep your time intentional. 🔒")
