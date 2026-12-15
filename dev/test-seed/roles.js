const endpoint = "/api/v1/auth/test-roles";
const request = (login = "") => fetch(endpoint, { method: "POST", headers: { "X-Test-Role": login || "list" } });

async function mount(bar) {
    const response = await request();
    if (response.status !== 200) return;
    const { current, users } = await response.json();
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `
        <style>
          :host { font-size:13px; flex:none }
          button,input { font:inherit; color:inherit; background:none; border:none; border-radius:8px }
          button { cursor:pointer; padding:7px 10px }
          button:hover,button:focus-visible,button[aria-current=true] { background:var(--muted) }
          input { border:1px solid var(--border) }
          #toggle { display:flex; align-items:center; gap:8px; border:1px solid var(--border) }
          b { color:var(--primary); font-size:11px; letter-spacing:.06em }
          span,small { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; display:block }
          span { max-width:min(23vw,260px) }
          [popover] { inset:60px 12px auto auto; margin:0; color:var(--foreground); background:var(--popover);
            border:1px solid var(--border); padding:8px; border-radius:12px; box-shadow:0 10px 32px #0002;
            width:min(390px,calc(100% - 42px)) }
          input, main button { width:100%; box-sizing:border-box; text-align:left }
          input { padding:10px; margin-bottom:6px }
          main { overflow:auto; max-height:min(480px,65dvh); overscroll-behavior:contain }
          small { color:var(--muted-foreground); margin-top:3px; font-size:12px }
          @media(max-width:760px) { span { display:none } }
        </style>
        <button id="toggle" popovertarget="roles"><b>ТЕСТ</b><span></span>⌄</button>
        <div id="roles" popover>
          <input type="search" autofocus placeholder="Роль, имя, кафедра или логин" aria-label="Поиск по профилям">
          <div role="status"></div><main></main>
        </div>`;
    const find = selector => root.querySelector(selector);
    const search = find("input"), list = find("main"), status = find("[role=status]");
    const active = users.find(user => user.login === current);
    find("span").textContent = active.role + " · " + active.name;
    find("#toggle").title = "Сменить профиль · " + current;
    for (const { login, role, name } of users) {
        const button = document.createElement("button");
        button.value = login;
        button.textContent = role;
        button.dataset.search = [role, name, login].join(" ").toLowerCase();
        button.appendChild(document.createElement("small")).textContent = name + " · " + login;
        button.setAttribute("aria-current", String(login === current));
        list.append(button);
    }
    search.oninput = () => {
        const query = search.value.trim().toLowerCase();
        for (const item of list.children) item.hidden = !item.dataset.search.includes(query);
        status.textContent = list.querySelector("button:not([hidden])") ? "" : "Профили не найдены";
        list.scrollTop = 0;
    };
    find("#roles").ontoggle = event => {
        if (event.newState === "closed") {
            search.value = "";
            search.oninput();
        }
    };
    list.onclick = async event => {
        const login = event.target.closest("button")?.value;
        if (!login || list.inert) return;
        if (login === current) return find("#roles").hidePopover();
        list.inert = true;
        status.textContent = "Вход…";
        const result = await request(login).catch(() => null);
        if (result?.status === 204) return location.replace("/lk");
        list.inert = false;
        status.textContent = "Не удалось сменить профиль. Обновите страницу и повторите вход.";
    };
    bar.lastElementChild.prepend(host);
}

function showSelector() {
    const bar = document.querySelector("[data-slot=sidebar-inset] header.sticky > .container");
    if (bar && location.pathname.startsWith("/lk")) {
        observer.disconnect();
        mount(bar).catch(() => console.warn("Тестовый переключатель недоступен"));
    }
}
const observer = new MutationObserver(showSelector);
observer.observe(document.querySelector("#root"), { childList: true, subtree: true });
showSelector();
