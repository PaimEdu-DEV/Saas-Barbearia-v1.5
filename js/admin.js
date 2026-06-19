import { api } from "./api.js";
import { getUsuarioAtual, logoutUsuario } from "./auth.js";

document.addEventListener("DOMContentLoaded", async () => {
  const user = await getUsuarioAtual();
  if (!user || !["admin", "barbeiro"].includes(user.role)) {
    window.location.replace("login.html?redirect=dashboard.html");
    return;
  }

  const isAdmin = user.role === "admin";
  const canManageSchedule = isAdmin;
  document.body.classList.toggle("staff-mode", !isAdmin);
  document.getElementById("topbar-usuario").textContent = `${user.nome} - ${isAdmin ? "Administrador" : "Funcionario"}`;
  if (!isAdmin) {
    document.querySelector('[data-target="tab-financeiro"]')?.remove();
  }
  window.adminLogout = logoutUsuario;

  const money = (value) => Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const formatDate = (value) => value?.split("-").reverse().join("/") || "-";
  const today = () => new Date().toLocaleDateString("en-CA");
  let clients = [];
  let team = [];
  let services = [];
  let serviceBeingEdited = null;
  let teamMemberBeingEdited = null;
  let financialData = null;
  let financialPeriod = "mensal";
  let financialPage = 1;
  let financialModalMode = "movimentacao";

  function reportError(error) {
    console.error(error);
    alert(error.message);
  }

  document.querySelectorAll(".nav-item").forEach((item) => {
    item.addEventListener("click", async (event) => {
      event.preventDefault();
      document.querySelectorAll(".nav-item").forEach((nav) => nav.classList.remove("active"));
      document.querySelectorAll(".tab-content").forEach((tab) => tab.classList.remove("active"));
      item.classList.add("active");
      const target = item.dataset.target;
      document.getElementById(target).classList.add("active");
      document.getElementById("topbar-title").textContent = item.textContent.trim();
      if (target === "tab-visao-geral") await loadDashboard();
      if (target === "tab-agenda") await loadAgenda();
      if (target === "tab-clientes") await loadClients();
      if (target === "tab-servicos") await loadServices();
      if (target === "tab-horarios") await loadScheduleSettings();
      if (target === "tab-equipe") await loadTeam();
      if (target === "tab-financeiro") await loadFinancial();
    });
  });

  const themeButton = document.getElementById("btn-theme-toggle");
  if (localStorage.getItem("theme") === "dark") document.body.classList.add("dark-mode");
  themeButton.addEventListener("click", () => {
    document.body.classList.toggle("dark-mode");
    localStorage.setItem("theme", document.body.classList.contains("dark-mode") ? "dark" : "light");
  });

  async function loadDashboard() {
    try {
      const data = await api("/admin/dashboard");
      document.getElementById("stat-hoje").textContent = data.agendamentosHoje;
      document.getElementById("stat-fat-hoje").textContent = money(data.faturamentoHoje);
      document.getElementById("stat-fat-mes").textContent = money(data.faturamentoMes);
      document.getElementById("stat-clientes").textContent = data.totalClientes;
      const body = document.getElementById("lista-proximos");
      body.innerHTML = data.proximos.length ? "" : '<tr><td colspan="5" style="text-align:center;">Nenhum agendamento hoje.</td></tr>';
      data.proximos.forEach((item) => {
        body.insertAdjacentHTML("beforeend", `
          <tr><td>${item.hora}</td><td>${item.nomeCliente}</td><td>${item.servico}</td>
          <td>${item.barbeiroNome}</td><td><span class="badge-status ${item.status.toLowerCase()}">${item.status}</span></td></tr>`);
      });
    } catch (error) {
      reportError(error);
    }
  }

  async function ensureTeamSelect(selectId) {
    if (!team.length) team = await api("/admin/equipe");
    const select = document.getElementById(selectId);
    const first = selectId === "filtro-barbeiro-agenda"
      ? '<option value="">Todos os barbeiros</option>'
      : '<option value="">Selecione...</option>';
    select.innerHTML = first + team.map((person) => `<option value="${person.id}">${person.nome}</option>`).join("");
  }

  async function loadAgenda() {
    const dateInput = document.getElementById("filtro-data-agenda");
    if (!dateInput.value) dateInput.value = today();
    await ensureTeamSelect("filtro-barbeiro-agenda");
    await renderAgenda();
  }

  async function renderAgenda() {
    const date = document.getElementById("filtro-data-agenda").value || today();
    const barber = document.getElementById("filtro-barbeiro-agenda").value;
    const body = document.getElementById("lista-agenda");
    body.innerHTML = '<tr><td colspan="6" style="text-align:center;">Carregando...</td></tr>';
    try {
      const data = await api(`/admin/agendamentos?data=${date}&barbeiroId=${barber || 0}`);
      body.innerHTML = data.length ? "" : '<tr><td colspan="6" style="text-align:center;">Nenhum agendamento.</td></tr>';
      data.forEach((item) => {
        const row = document.createElement("tr");
        const canChangeAppointment = isAdmin || item.barbeiroId === user.id;
        row.innerHTML = `
          <td>${item.hora}</td><td>${item.nomeCliente}</td><td>${item.servico}</td><td>${item.barbeiroNome}</td>
          <td><span class="badge-status ${item.status.toLowerCase()}">${item.status}</span></td>
          <td class="actions-column">${canChangeAppointment ? `<div class="table-actions">
            <button class="btn-icon complete" title="Concluir">OK</button>
            <button class="btn-icon delete" title="Cancelar">X</button>
          </div>` : "-"}</td>`;
        row.querySelector(".complete")?.addEventListener("click", () => updateStatus(item.id, "Concluido"));
        row.querySelector(".delete")?.addEventListener("click", () => updateStatus(item.id, "Cancelado"));
        body.appendChild(row);
      });
    } catch (error) {
      body.innerHTML = `<tr><td colspan="6" style="color:red;text-align:center;">${error.message}</td></tr>`;
    }
  }

  async function updateStatus(id, status) {
    if (!confirm(`Alterar o atendimento para ${status}?`)) return;
    try {
      await api(`/admin/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) });
      await renderAgenda();
      await loadDashboard();
    } catch (error) {
      reportError(error);
    }
  }

  document.getElementById("filtro-data-agenda").addEventListener("change", renderAgenda);
  document.getElementById("filtro-barbeiro-agenda").addEventListener("change", renderAgenda);

  async function loadClients() {
    try {
      clients = await api("/admin/clientes");
      renderClients(clients);
    } catch (error) {
      reportError(error);
    }
  }

  function renderClients(list) {
    const body = document.getElementById("lista-clientes");
    body.innerHTML = list.length ? "" : '<tr><td colspan="5" style="text-align:center;">Nenhum cliente.</td></tr>';
    list.forEach((client) => {
      const row = document.createElement("tr");
      row.innerHTML = `
        <td><button class="link-button">${client.nome}${client.bloqueado ? " (bloqueado)" : ""}</button></td>
        <td>${client.whatsapp || "-"}</td><td>${client.totalCortes}</td><td>${money(client.totalGasto)}</td>
        <td class="actions-column"><div class="table-actions client-actions">
          <button class="btn-icon view">Ver</button>
          ${isAdmin ? `<button class="btn-icon ${client.bloqueado ? "" : "delete"} block">${client.bloqueado ? "Desbloquear" : "Bloquear"}</button>
          <button class="btn-icon remove-client" title="Remover cliente" aria-label="Remover cliente">&times;</button>` : ""}
        </div></td>`;
      row.querySelector(".link-button").addEventListener("click", () => viewClient(client.id));
      row.querySelector(".view").addEventListener("click", () => viewClient(client.id));
      row.querySelector(".block")?.addEventListener("click", () => toggleClient(client));
      row.querySelector(".remove-client")?.addEventListener("click", () => removeClient(client));
      body.appendChild(row);
    });
  }

  document.getElementById("busca-cliente").addEventListener("input", (event) => {
    const query = event.target.value.toLowerCase();
    renderClients(clients.filter((client) => client.nome.toLowerCase().includes(query)));
  });

  async function toggleClient(client) {
    try {
      await api(`/admin/clientes/${client.id}`, {
        method: "PATCH",
        body: JSON.stringify({ bloqueado: !client.bloqueado, observacoes: client.observacoes || "" })
      });
      await loadClients();
    } catch (error) {
      reportError(error);
    }
  }

  async function removeClient(client) {
    if (!confirm(`Remover ${client.nome}? O historico de atendimentos sera preservado.`)) return;
    try {
      await api(`/admin/clientes/${client.id}`, { method: "DELETE" });
      await loadClients();
    } catch (error) {
      reportError(error);
    }
  }

  async function viewClient(id) {
    try {
      const client = await api(`/admin/clientes/${id}`);
      const total = client.historico.filter((item) => item.status === "Concluido").reduce((sum, item) => sum + item.preco, 0);
      const rows = client.historico.map((item) => `
        <tr><td>${formatDate(item.data)}</td><td>${item.hora}</td><td>${item.servico}</td>
        <td>${item.barbeiroNome}</td><td>${money(item.preco)}</td><td>${item.status}</td></tr>`).join("");
      document.getElementById("perfil-cliente-conteudo").innerHTML = `
        <div class="client-summary">
          <div><strong>Nome:</strong><br>${client.nome}</div><div><strong>WhatsApp:</strong><br>${client.whatsapp || "-"}</div>
          <div><strong>E-mail:</strong><br>${client.email}</div><div><strong>Status:</strong><br>${client.bloqueado ? "Bloqueado" : "Ativo"}</div>
          <div><strong>Total gasto:</strong><br>${money(total)}</div>
        </div>
        <h4 style="margin:1.5rem 0 1rem;">Observacoes internas</h4>
        <textarea id="cliente-observacoes" class="input-filtro" style="width:100%;min-height:80px;" ${isAdmin ? "" : "readonly"}>${client.observacoes || ""}</textarea>
        ${isAdmin ? '<button id="salvar-observacoes" class="btn-primary" style="margin:10px 0;">Salvar observacoes</button>' : ""}
        <div style="overflow-x:auto;"><table class="admin-table"><thead><tr><th>Data</th><th>Hora</th><th>Servico</th><th>Barbeiro</th><th>Valor</th><th>Status</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="6">Sem historico.</td></tr>'}</tbody></table></div>`;
      document.getElementById("salvar-observacoes")?.addEventListener("click", async () => {
        await api(`/admin/clientes/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ bloqueado: client.bloqueado, observacoes: document.getElementById("cliente-observacoes").value })
        });
        alert("Observacoes salvas.");
      });
      document.getElementById("modal-cliente").style.display = "grid";
    } catch (error) {
      reportError(error);
    }
  }
  window.fecharModalCliente = () => document.getElementById("modal-cliente").style.display = "none";

  async function loadServices() {
    try {
      services = await api("/admin/servicos");
      const body = document.getElementById("lista-servicos-admin");
      body.innerHTML = services.length ? "" : '<tr><td colspan="5">Nenhum servico.</td></tr>';
      services.filter((service) => service.ativo).forEach((service) => {
        const row = document.createElement("tr");
        row.className = "service-row";
        row.dataset.serviceId = service.id;
        row.innerHTML = `<td>${isAdmin ? '<button type="button" class="drag-handle" title="Segure e arraste para reordenar" aria-label="Reordenar servico"><i class="fa-solid fa-grip-vertical"></i></button>' : ""}</td>
          <td>${service.nome}</td><td>${money(service.preco)}</td><td>${service.duracao} min</td>
          <td class="actions-column">${isAdmin ? '<div class="table-actions"><button class="btn-icon edit"><i class="fa-solid fa-pen"></i> Editar</button><button class="btn-icon delete"><i class="fa-regular fa-trash-can"></i> Excluir</button></div>' : "-"}</td>`;
        row.querySelector(".edit")?.addEventListener("click", () => openServiceModal(service));
        row.querySelector(".delete")?.addEventListener("click", async () => {
          if (confirm("Desativar este servico?")) {
            await api(`/admin/servicos/${service.id}`, { method: "DELETE" });
            await loadServices();
          }
        });
        if (isAdmin) {
          row.querySelector(".drag-handle").draggable = true;
          configureServiceDrag(row, body);
        }
        body.appendChild(row);
      });
    } catch (error) {
      reportError(error);
    }
  }

  function configureServiceDrag(row, body) {
    row.addEventListener("dragstart", (event) => {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", row.dataset.serviceId);
      requestAnimationFrame(() => row.classList.add("dragging"));
    });
    row.addEventListener("dragend", () => {
      row.classList.remove("dragging");
      body.querySelectorAll(".drag-over").forEach((item) => item.classList.remove("drag-over"));
    });
    row.addEventListener("dragover", (event) => {
      event.preventDefault();
      const dragging = body.querySelector(".dragging");
      if (!dragging || dragging === row) return;
      body.querySelectorAll(".drag-over").forEach((item) => item.classList.remove("drag-over"));
      row.classList.add("drag-over");
      const bounds = row.getBoundingClientRect();
      body.insertBefore(dragging, event.clientY < bounds.top + bounds.height / 2 ? row : row.nextSibling);
    });
    row.addEventListener("drop", async (event) => {
      event.preventDefault();
      row.classList.remove("drag-over");
      const ids = [...body.querySelectorAll(".service-row")].map((item) => Number(item.dataset.serviceId));
      try {
        await api("/admin/servicos/reordenar", {
          method: "PATCH",
          body: JSON.stringify({ ids })
        });
        services = ids.map((id, index) => ({ ...services.find((service) => service.id === id), ordem: index + 1 }));
      } catch (error) {
        reportError(error);
        await loadServices();
      }
    });
  }

  function resetServiceForm() {
    serviceBeingEdited = null;
    const form = document.getElementById("form-servico");
    form.reset();
    document.getElementById("serv-id").value = "";
    document.getElementById("serv-duracao").value = "60";
    document.getElementById("modal-servico-titulo").textContent = "Novo servico";
    document.getElementById("modal-servico-kicker").textContent = "Catalogo de servicos";
    document.getElementById("btn-salvar-servico").textContent = "Criar servico";
  }

  function openServiceModal(service = null) {
    resetServiceForm();
    if (service) {
      serviceBeingEdited = service;
      document.getElementById("serv-id").value = service.id;
      document.getElementById("serv-nome").value = service.nome;
      document.getElementById("serv-preco").value = Number(service.preco).toFixed(2);
      document.getElementById("serv-duracao").value = service.duracao;
      document.getElementById("modal-servico-titulo").textContent = "Editar servico";
      document.getElementById("modal-servico-kicker").textContent = "Atualizar catalogo";
      document.getElementById("btn-salvar-servico").textContent = "Salvar alteracoes";
    }
    document.getElementById("modal-servico").style.display = "grid";
    setTimeout(() => document.getElementById("serv-nome").focus(), 0);
  }

  window.abrirModalServico = () => {
    if (isAdmin) openServiceModal();
  };
  window.fecharModalServico = () => {
    document.getElementById("modal-servico").style.display = "none";
    resetServiceForm();
  };
  document.getElementById("form-servico").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = document.getElementById("btn-salvar-servico");
    const editing = Boolean(serviceBeingEdited);
    button.disabled = true;
    button.textContent = editing ? "Salvando..." : "Criando...";
    try {
      await api(editing ? `/admin/servicos/${serviceBeingEdited.id}` : "/admin/servicos", {
        method: editing ? "PUT" : "POST",
        body: JSON.stringify({
          nome: document.getElementById("serv-nome").value,
          preco: document.getElementById("serv-preco").value,
          duracao: document.getElementById("serv-duracao").value
        })
      });
      window.fecharModalServico();
      await loadServices();
    } catch (error) {
      reportError(error);
    } finally {
      button.disabled = false;
      if (document.getElementById("modal-servico").style.display !== "none") {
        button.textContent = editing ? "Salvar alteracoes" : "Criar servico";
      }
    }
  });

  async function loadScheduleSettings() {
    try {
      const data = await api("/admin/horarios");
      const scheduleTab = document.getElementById("tab-horarios");
      scheduleTab.classList.toggle("schedule-readonly", !isAdmin);
      let banner = scheduleTab.querySelector(".staff-readonly-banner");
      if (!isAdmin && !banner) {
        banner = document.createElement("div");
        banner.className = "staff-readonly-banner";
        banner.innerHTML = "<strong>Visualizacao da agenda</strong><br>Somente o administrador pode alterar horarios, folgas e dias bloqueados.";
        scheduleTab.prepend(banner);
      }
      const weekdayNames = ["Domingo", "Segunda", "Terca", "Quarta", "Quinta", "Sexta", "Sabado"];
      document.getElementById("hora-abertura").value = data.config.abertura;
      document.getElementById("hora-fechamento").value = data.config.fechamento;
      document.getElementById("almoco-inicio").value = data.config.almocoInicio;
      document.getElementById("almoco-fim").value = data.config.almocoFim;
      document.getElementById("cancelamento-antecedencia").value = String(data.config.cancelamentoAntecedenciaDias || 1);
      document.getElementById("data-bloquear").min = today();
      document.querySelectorAll("#form-horarios input, #form-horarios select, #data-bloquear, #motivo-bloqueio").forEach((field) => {
        field.disabled = !isAdmin;
      });

      const blockedWeekdays = new Map(data.diasSemanaBloqueados.map((day) => [day.diaSemana, day]));
      const weekdayGrid = document.getElementById("dias-semana-bloqueio");
      weekdayGrid.innerHTML = "";
      weekdayNames.forEach((name, dayNumber) => {
        const blocked = blockedWeekdays.get(dayNumber);
        const button = document.createElement("button");
        button.type = "button";
        button.className = `weekday-block-button${blocked ? " blocked" : ""}`;
        button.disabled = !canManageSchedule;
        button.innerHTML = `<span>${name.slice(0, 3)}</span><strong>${name}</strong><small>${blocked ? "Bloqueado" : "Disponivel"}</small>`;
        button.addEventListener("click", async () => {
          if (!canManageSchedule) return;
          try {
            if (blocked) {
              await api(`/admin/dias-semana-bloqueados/${blocked.id}`, { method: "DELETE" });
            } else {
              await api("/admin/dias-semana-bloqueados", {
                method: "POST",
                body: JSON.stringify({ diaSemana: dayNumber })
              });
            }
            await loadScheduleSettings();
          } catch (error) {
            reportError(error);
          }
        });
        weekdayGrid.appendChild(button);
      });

      const list = document.getElementById("lista-dias-bloqueados");
      list.innerHTML = data.diasBloqueados.length ? "" : '<p class="text-muted">Nenhum dia bloqueado.</p>';
      data.diasBloqueados.forEach((day) => {
        const item = document.createElement("div");
        item.className = "dia-bloqueado-item";
        item.innerHTML = `<span>${formatDate(day.data)} ${day.motivo || ""}</span>${canManageSchedule ? '<button class="btn-icon">X</button>' : ""}`;
        item.querySelector("button")?.addEventListener("click", async () => {
          await api(`/admin/dias-bloqueados/${day.id}`, { method: "DELETE" });
          await loadScheduleSettings();
        });
        list.appendChild(item);
      });
    } catch (error) {
      reportError(error);
    }
  }

  document.getElementById("form-horarios").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!isAdmin) return;
    try {
      await api("/admin/horarios", {
        method: "PUT",
        body: JSON.stringify({
          abertura: document.getElementById("hora-abertura").value,
          fechamento: document.getElementById("hora-fechamento").value,
          almocoInicio: document.getElementById("almoco-inicio").value,
          almocoFim: document.getElementById("almoco-fim").value,
          cancelamentoAntecedenciaDias: Number(document.getElementById("cancelamento-antecedencia").value)
        })
      });
      alert("Horarios salvos.");
    } catch (error) {
      reportError(error);
    }
  });

  window.bloquearDia = async () => {
    if (!canManageSchedule) return;
    try {
      await api("/admin/dias-bloqueados", {
        method: "POST",
        body: JSON.stringify({
          data: document.getElementById("data-bloquear").value,
          motivo: document.getElementById("motivo-bloqueio").value
        })
      });
      document.getElementById("data-bloquear").value = "";
      document.getElementById("motivo-bloqueio").value = "";
      await loadScheduleSettings();
    } catch (error) {
      reportError(error);
    }
  };

  async function loadTeam() {
    try {
      team = await api("/admin/equipe");
      document.getElementById("btn-novo-barbeiro").style.display = isAdmin ? "" : "none";
      const body = document.getElementById("lista-equipe");
      body.innerHTML = "";
      team.forEach((person) => {
        const row = document.createElement("tr");
        row.innerHTML = `<td><div class="team-person"><span class="team-avatar">${person.fotoUrl ? `<img src="${person.fotoUrl}" alt="">` : '<i class="fa-solid fa-user"></i>'}</span><strong>${person.nome}</strong></div></td><td>${person.email}</td><td><span class="badge ${person.role}">${person.role}</span></td>
          <td>${person.media ? `${person.media.toFixed(1)} (${person.totalAvaliacoes})` : "Sem avaliacoes"}</td>
          <td class="actions-column">${isAdmin ? `<div class="table-actions"><button class="btn-icon edit-team">Editar</button>${person.role === "barbeiro" ? '<button class="btn-icon delete">Remover</button>' : ""}</div>` : "-"}</td>`;
        row.querySelector(".edit-team")?.addEventListener("click", () => window.abrirModalBarbeiro(person));
        row.querySelector(".delete")?.addEventListener("click", async () => {
          if (confirm("Remover este barbeiro?")) {
            await api(`/admin/equipe/${person.id}`, { method: "DELETE" });
            team = [];
            await loadTeam();
          }
        });
        body.appendChild(row);
      });
    } catch (error) {
      reportError(error);
    }
  }

  window.abrirModalBarbeiro = (person = null) => {
    if (!isAdmin) return;
    teamMemberBeingEdited = person;
    document.getElementById("form-barbeiro").reset();
    document.getElementById("barb-id").value = person?.id || "";
    document.getElementById("barb-nome").value = person?.nome || "";
    document.getElementById("barb-email").value = person?.email || "";
    document.getElementById("barb-tel").value = person?.whatsapp || "";
    document.getElementById("barb-senha").required = !person;
    document.getElementById("barb-senha").value = "";
    document.getElementById("barb-senha-label").textContent = person ? "Nova senha (opcional)" : "Senha inicial";
    document.getElementById("modal-barbeiro-titulo").textContent = person ? "Editar integrante" : "Novo barbeiro";
    document.getElementById("btn-salvar-barbeiro").textContent = person ? "Salvar integrante" : "Cadastrar barbeiro";
    barberPhotoData = person?.fotoUrl || "";
    barberPhotoPreview.innerHTML = barberPhotoData ? `<img src="${barberPhotoData}" alt="Foto atual">` : '<i class="fa-solid fa-user"></i>';
    document.getElementById("modal-barbeiro").style.display = "grid";
  };
  window.fecharModalBarbeiro = () => {
    teamMemberBeingEdited = null;
    document.getElementById("modal-barbeiro").style.display = "none";
  };
  const barberPhotoInput = document.getElementById("barb-foto");
  const barberPhotoPreview = document.getElementById("barb-foto-preview");
  let barberPhotoData = "";

  barberPhotoInput.addEventListener("change", () => {
    const file = barberPhotoInput.files[0];
    barberPhotoData = "";
    barberPhotoPreview.innerHTML = '<i class="fa-solid fa-user"></i>';
    if (!file) return;
    if (file.size > 1_500_000) {
      barberPhotoInput.value = "";
      return alert("Escolha uma foto de ate 1,5 MB.");
    }
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      barberPhotoData = reader.result;
      barberPhotoPreview.innerHTML = `<img src="${barberPhotoData}" alt="Previa da foto">`;
    });
    reader.readAsDataURL(file);
  });

  document.getElementById("form-barbeiro").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const payload = {
        nome: document.getElementById("barb-nome").value,
        email: document.getElementById("barb-email").value,
        senha: document.getElementById("barb-senha").value,
        whatsapp: document.getElementById("barb-tel").value,
        fotoUrl: barberPhotoData
      };
      const editingId = document.getElementById("barb-id").value;
      await api(editingId ? `/admin/equipe/${editingId}` : "/admin/equipe", {
        method: editingId ? "PUT" : "POST",
        body: JSON.stringify(payload)
      });
      event.target.reset();
      barberPhotoData = "";
      barberPhotoPreview.innerHTML = '<i class="fa-solid fa-user"></i>';
      window.fecharModalBarbeiro();
      team = [];
      await loadTeam();
    } catch (error) {
      reportError(error);
    }
  });

  function percentText(value) {
    const signal = value >= 0 ? "+" : "";
    return `${signal}${value.toFixed(1)}%`;
  }

  function miniLine(points) {
    const values = points.length ? points.map((item) => item.valor) : [0];
    const max = Math.max(...values, 1);
    const width = 620;
    const height = 190;
    const step = points.length > 1 ? width / (points.length - 1) : width;
    const coords = values.map((value, index) => `${index * step},${height - (value / max) * 150 - 20}`).join(" ");
    return `<svg class="finance-line-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Evolucao do faturamento">
      <polyline points="${coords}" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></polyline>
      ${coords.split(" ").map((pair) => `<circle cx="${pair.split(",")[0]}" cy="${pair.split(",")[1]}" r="4"></circle>`).join("")}
    </svg>`;
  }

  function barChart(items) {
    const max = Math.max(...items.map((item) => item.receita), 1);
    return `<div class="finance-bars">${items.map((item) => `
      <div class="finance-bar-row"><span>${item.ranking}. ${item.servico}</span><div><i style="width:${Math.max(6, (item.receita / max) * 100)}%"></i></div><strong>${money(item.receita)}</strong></div>
    `).join("") || '<p class="text-muted">Sem vendas no periodo.</p>'}</div>`;
  }

  function pieChart(items) {
    const total = items.reduce((sum, item) => sum + item.valor, 0) || 1;
    let current = 0;
    const colors = ["#c46f3b", "#17201d", "#6f8f84", "#d9a441"];
    const gradient = items.map((item, index) => {
      const start = current;
      const end = current + (item.valor / total) * 100;
      current = end;
      return `${colors[index % colors.length]} ${start}% ${end}%`;
    }).join(", ");
    return `<div class="finance-pie" style="background:conic-gradient(${gradient || "#ddd 0 100%"})"></div>`;
  }

  function renderRows(rows, columns, empty = "Sem registros.") {
    if (!rows.length) return `<tr><td colspan="${columns.length}" style="text-align:center;">${empty}</td></tr>`;
    return rows.map((row) => `<tr>${columns.map((column) => `<td>${column(row)}</td>`).join("")}</tr>`).join("");
  }

  function renderFinancial() {
    const root = document.getElementById("financeiro-root");
    const data = financialData;
    const fluxoQuery = document.getElementById("financeiro-busca")?.value?.toLowerCase() || "";
    const fluxoTipo = document.getElementById("financeiro-tipo")?.value || "";
    const filteredFluxo = data.fluxo.filter((item) =>
      (!fluxoTipo || item.tipo === fluxoTipo)
      && [item.data, item.tipo, item.categoria, item.descricao, item.status].join(" ").toLowerCase().includes(fluxoQuery)
    );
    const pageSize = 8;
    const totalPages = Math.max(1, Math.ceil(filteredFluxo.length / pageSize));
    financialPage = Math.min(financialPage, totalPages);
    const visibleFluxo = filteredFluxo.slice((financialPage - 1) * pageSize, financialPage * pageSize);
    const totalPagamentos = data.pagamentos.reduce((sum, item) => sum + item.valor, 0) || 1;
    const diasRestantes = data.metas.restante;

    root.innerHTML = `
      <div class="finance-hero">
        <div><span class="settings-kicker">Gestao financeira</span><h2>Financeiro</h2><p class="text-muted">Indicadores, caixa, despesas e desempenho comercial em uma visao executiva.</p></div>
        <div class="finance-actions"><button class="btn-outline" onclick="window.financeReport('diario')">Diario</button><button class="btn-outline" onclick="window.financeReport('semanal')">Semanal</button><button class="btn-outline" onclick="window.financeReport('mensal')">Mensal</button><button class="btn-outline" onclick="window.financeReport('anual')">Anual</button><button class="btn-primary" onclick="window.financeExport('PDF')">PDF</button><button class="btn-primary" onclick="window.financeExport('Excel')">Excel</button></div>
      </div>
      <div class="finance-layout">
        <div class="finance-main">
          <div class="finance-summary-grid">
            ${[
              ["Faturamento Hoje", data.resumo.faturamentoHoje],
              ["Faturamento Semana", data.resumo.faturamentoSemana],
              ["Faturamento Mes", data.resumo.faturamentoMes],
              ["Lucro Liquido", data.resumo.lucroLiquido],
              ["Ticket Medio", data.resumo.ticketMedio],
              ["Caixa Atual", data.resumo.caixaAtual]
            ].map(([label, value]) => `<article class="finance-card"><span>${label}</span><strong>${money(value)}</strong></article>`).join("")}
          </div>

          <section class="finance-panel">
            <div class="finance-panel-head"><div><span>Evolucao do Faturamento</span><h3>Receita no periodo</h3></div><div class="segmented">${["diario","semanal","mensal"].map((period) => `<button class="${financialPeriod === period ? "active" : ""}" data-finance-period="${period}">${period}</button>`).join("")}</div></div>
            ${miniLine(data.evolucao)}
          </section>

          <section class="finance-panel">
            <div class="finance-panel-head"><div><span>Fluxo de Caixa</span><h3>Movimentacoes</h3></div><button class="btn-primary" onclick="window.novaMovimentacao()">Nova Movimentacao</button></div>
            <div class="finance-filters"><input id="financeiro-busca" class="input-filtro" placeholder="Buscar movimentacao" value="${fluxoQuery}"><select id="financeiro-tipo" class="input-filtro"><option value="">Todos</option><option value="Entrada" ${fluxoTipo === "Entrada" ? "selected" : ""}>Entrada</option><option value="Saida" ${fluxoTipo === "Saida" ? "selected" : ""}>Saida</option></select></div>
            <div class="table-container"><table class="admin-table"><thead><tr><th>Data</th><th>Tipo</th><th>Categoria</th><th>Descricao</th><th>Valor</th><th>Status</th></tr></thead><tbody>${renderRows(visibleFluxo, [
              (row) => formatDate(row.data), (row) => row.tipo, (row) => row.categoria, (row) => row.descricao, (row) => money(row.valor), (row) => `<span class="badge-status ${row.status.toLowerCase()}">${row.status}</span>`
            ])}</tbody></table></div>
            <div class="finance-pagination"><button class="btn-icon" data-finance-page="-1">Anterior</button><span>Pagina ${financialPage} de ${totalPages}</span><button class="btn-icon" data-finance-page="1">Proxima</button></div>
          </section>

          <div class="finance-two">
            <section class="finance-panel"><div class="finance-panel-head"><div><span>Despesas</span><h3>Custos operacionais</h3></div><button class="btn-primary" onclick="window.adicionarDespesa()">Adicionar Despesa</button></div><div class="table-container"><table class="admin-table"><thead><tr><th>Descricao</th><th>Categoria</th><th>Data</th><th>Valor</th><th>Status</th></tr></thead><tbody>${renderRows(data.despesas, [(r)=>r.Descricao, (r)=>r.Categoria, (r)=>formatDate(r.Data || r.data), (r)=>money(r.valor), (r)=>`<span class="badge-status ${String(r.Status).toLowerCase()}">${r.Status}</span>`])}</tbody></table></div></section>
            <section class="finance-panel"><div class="finance-panel-head"><div><span>Contas a Pagar</span><h3>Vencimentos</h3></div><button class="btn-primary" onclick="window.adicionarConta()">Adicionar Conta</button></div><div class="table-container"><table class="admin-table"><thead><tr><th>Conta</th><th>Categoria</th><th>Valor</th><th>Vencimento</th><th>Status</th><th>Acoes</th></tr></thead><tbody>${renderRows(data.contas, [(r)=>r.Conta, (r)=>r.Categoria, (r)=>money(r.valor), (r)=>`<strong class="${r.Status !== "Pago" ? "due-soon" : ""}">${formatDate(r.Vencimento)}</strong>`, (r)=>`<span class="badge-status ${String(r.Status).toLowerCase()}">${r.Status}</span>`, (r)=>r.Status === "Pago" ? "-" : `<button class="btn-icon" data-pay-account="${r.Id}">Pagar</button>`])}</tbody></table></div></section>
          </div>

          <div class="finance-two">
            <section class="finance-panel"><div class="finance-panel-head"><div><span>Formas de Pagamento</span><h3>Distribuicao</h3></div></div><div class="finance-payment-grid">${pieChart(data.pagamentos)}<div>${["PIX","Dinheiro","Debito","Credito"].map((method) => {
              const item = data.pagamentos.find((payment) => payment.forma.toLowerCase() === method.toLowerCase()) || { valor: 0, quantidade: 0 };
              return `<div class="payment-row"><strong>${method}</strong><span>${money(item.valor)} - ${((item.valor / totalPagamentos) * 100).toFixed(1)}% - ${item.quantidade} pagamentos</span></div>`;
            }).join("")}</div></div></section>
            <section class="finance-panel"><div class="finance-panel-head"><div><span>Metas Financeiras</span><h3>Meta mensal</h3></div><button class="btn-outline" onclick="window.editarMetaFinanceira()">Editar meta</button></div><div class="goal-box"><strong>${money(data.metas.valorAtual)}</strong><span>de ${money(data.metas.metaMensal)}</span><div class="goal-bar"><i style="width:${Math.min(100, data.metas.percentual)}%"></i></div><p>${data.metas.percentual.toFixed(1)}% atingido - faltam ${money(diasRestantes)}</p></div></section>
          </div>

          <div class="finance-two">
            <section class="finance-panel"><div class="finance-panel-head"><div><span>Faturamento por Barbeiro</span><h3>Performance da equipe</h3></div></div><div class="table-container"><table class="admin-table"><thead><tr><th>Nome</th><th>Servicos</th><th>Receita</th><th>Ticket medio</th></tr></thead><tbody>${renderRows(data.barbeiros, [(r)=>`${r.nome} ${r.destaque ? '<span class="highlight-seal">Destaque do Mes</span>' : ""}`, (r)=>r.servicos, (r)=>money(r.receita), (r)=>money(r.ticket)])}</tbody></table></div></section>
            <section class="finance-panel"><div class="finance-panel-head"><div><span>Faturamento por Servico</span><h3>Ranking de vendas</h3></div></div>${barChart(data.servicos)}<div class="table-container"><table class="admin-table"><thead><tr><th>Servico</th><th>Quantidade</th><th>Receita</th></tr></thead><tbody>${renderRows(data.servicos, [(r)=>`${r.ranking}. ${r.servico}`, (r)=>r.quantidade, (r)=>money(r.receita)])}</tbody></table></div></section>
          </div>

          <section class="finance-panel"><div class="finance-panel-head"><div><span>Clientes VIP</span><h3>Maiores clientes</h3></div></div><div class="table-container"><table class="admin-table"><thead><tr><th>Nome</th><th>Total gasto</th><th>Visitas</th><th>Ultima visita</th></tr></thead><tbody>${renderRows(data.clientesVip, [(r)=>`${r.nome} ${r.top ? '<span class="highlight-seal">TOP 3</span>' : ""}`, (r)=>money(r.totalGasto), (r)=>r.visitas, (r)=>formatDate(r.ultimaVisita)])}</tbody></table></div></section>

          <div class="finance-summary-grid comparisons">
            <article class="finance-card"><span>Hoje x Ontem</span><strong class="${data.comparativos.hojeOntem >= 0 ? "positive" : "negative"}">${percentText(data.comparativos.hojeOntem)}</strong></article>
            <article class="finance-card"><span>Semana Atual x Anterior</span><strong class="${data.comparativos.semana >= 0 ? "positive" : "negative"}">${percentText(data.comparativos.semana)}</strong></article>
            <article class="finance-card"><span>Mes Atual x Anterior</span><strong class="${data.comparativos.mes >= 0 ? "positive" : "negative"}">${percentText(data.comparativos.mes)}</strong></article>
            <article class="finance-card"><span>Previsao</span><p>Se o desempenho continuar nesse ritmo, o faturamento estimado para o final do mes sera de <strong>${money(data.previsao)}</strong>.</p></article>
          </div>
        </div>

        <aside class="finance-alerts"><span class="settings-kicker">Alertas Financeiros</span><h3>Painel lateral</h3>${data.alertas.map((alert) => `<div class="alert-item"><i class="fa-solid fa-triangle-exclamation"></i><span>${alert}</span></div>`).join("")}</aside>
      </div>`;

    root.querySelectorAll("[data-finance-period]").forEach((button) => button.addEventListener("click", async () => {
      financialPeriod = button.dataset.financePeriod;
      financialPage = 1;
      await loadFinancial();
    }));
    root.querySelector("#financeiro-busca")?.addEventListener("input", () => {
      financialPage = 1;
      renderFinancial();
    });
    root.querySelector("#financeiro-tipo")?.addEventListener("change", () => {
      financialPage = 1;
      renderFinancial();
    });
    root.querySelectorAll("[data-finance-page]").forEach((button) => button.addEventListener("click", () => {
      financialPage = Math.max(1, financialPage + Number(button.dataset.financePage));
      renderFinancial();
    }));
    root.querySelectorAll("[data-pay-account]").forEach((button) => button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await api(`/admin/financeiro/contas/${button.dataset.payAccount}`, {
          method: "PATCH",
          body: JSON.stringify({ status: "Pago" })
        });
        await loadFinancial();
      } catch (error) {
        reportError(error);
      } finally {
        button.disabled = false;
      }
    }));
  }

  async function loadFinancial() {
    const root = document.getElementById("financeiro-root");
    root.innerHTML = '<div class="finance-panel"><p class="text-muted">Carregando financeiro...</p></div>';
    try {
      financialData = await api(`/admin/financeiro?periodo=${financialPeriod}`);
      renderFinancial();
    } catch (error) {
      root.innerHTML = `<div class="finance-panel"><p style="color:var(--danger);">${error.message}</p></div>`;
    }
  }

  function fillFinancialCategories(mode) {
    const select = document.getElementById("financeiro-modal-categoria");
    const categories = mode === "despesa" || mode === "conta"
      ? ["Aluguel", "Agua", "Luz", "Internet", "Produtos", "Funcionarios", "Impostos", "Marketing", "Outros"]
      : ["Servico", "Produto", "Comissao", "Ajuste de caixa", "Operacional", "Outros"];
    select.innerHTML = categories.map((category) => `<option value="${category}">${category}</option>`).join("");
  }

  function setFinancialModalFieldVisibility({ tipo = true, data = true, categoria = true, status = true, descricao = true, pagamento = true }) {
    document.getElementById("financeiro-campo-tipo").style.display = tipo ? "block" : "none";
    document.getElementById("financeiro-modal-data").closest(".form-group").style.display = data ? "block" : "none";
    document.getElementById("financeiro-modal-categoria").closest(".form-group").style.display = categoria ? "block" : "none";
    document.getElementById("financeiro-modal-status").closest(".form-group").style.display = status ? "block" : "none";
    document.getElementById("financeiro-modal-descricao").closest(".form-group").style.display = descricao ? "block" : "none";
    document.getElementById("financeiro-campo-pagamento").style.display = pagamento ? "block" : "none";
  }

  function openFinancialModal(mode) {
    financialModalMode = mode;
    const isExpense = mode === "despesa";
    const isAccount = mode === "conta";
    const isGoal = mode === "meta";
    fillFinancialCategories(mode);
    document.getElementById("modal-financeiro-titulo").textContent = isGoal ? "Editar meta mensal" : isAccount ? "Adicionar conta" : isExpense ? "Adicionar despesa" : "Nova movimentacao";
    setFinancialModalFieldVisibility({
      tipo: !isExpense && !isAccount && !isGoal,
      data: !isGoal,
      categoria: !isGoal,
      status: !isGoal,
      descricao: !isGoal,
      pagamento: !isExpense && !isAccount && !isGoal
    });
    document.getElementById("financeiro-data-label").textContent = isAccount ? "Vencimento" : "Data";
    document.getElementById("financeiro-descricao-label").textContent = isAccount ? "Conta" : "Descricao";
    document.getElementById("financeiro-valor-label").textContent = isGoal ? "Meta mensal" : "Valor";
    document.getElementById("financeiro-modal-data").value = today();
    document.getElementById("financeiro-modal-tipo").value = isExpense ? "Saida" : "Entrada";
    document.getElementById("financeiro-modal-status").value = isExpense || isAccount ? "Pendente" : "Confirmado";
    document.getElementById("financeiro-modal-descricao").value = "";
    document.getElementById("financeiro-modal-valor").value = isGoal && financialData ? financialData.metas.metaMensal : "";
    document.getElementById("financeiro-modal-pagamento").value = "PIX";
    document.getElementById("btn-salvar-financeiro").textContent = isGoal ? "Salvar meta" : isAccount ? "Adicionar conta" : isExpense ? "Adicionar despesa" : "Salvar movimentacao";
    document.getElementById("modal-financeiro").style.display = "grid";
    document.getElementById(isGoal ? "financeiro-modal-valor" : "financeiro-modal-descricao").focus();
  }

  window.novaMovimentacao = () => openFinancialModal("movimentacao");
  window.adicionarDespesa = () => openFinancialModal("despesa");
  window.adicionarConta = () => openFinancialModal("conta");
  window.editarMetaFinanceira = () => openFinancialModal("meta");
  window.fecharModalFinanceiro = () => {
    document.getElementById("modal-financeiro").style.display = "none";
    document.getElementById("form-financeiro").reset();
  };

  document.getElementById("form-financeiro").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = document.getElementById("btn-salvar-financeiro");
    button.disabled = true;
    const payload = {
      data: document.getElementById("financeiro-modal-data").value,
      categoria: document.getElementById("financeiro-modal-categoria").value,
      descricao: document.getElementById("financeiro-modal-descricao").value.trim(),
      valor: document.getElementById("financeiro-modal-valor").value,
      status: document.getElementById("financeiro-modal-status").value
    };
    try {
      if (financialModalMode === "meta") {
        await api("/admin/financeiro/meta", {
          method: "PUT",
          body: JSON.stringify({ metaMensal: payload.valor })
        });
      } else if (financialModalMode === "conta") {
        await api("/admin/financeiro/contas", {
          method: "POST",
          body: JSON.stringify({
            conta: payload.descricao,
            categoria: payload.categoria,
            valor: payload.valor,
            vencimento: payload.data,
            status: payload.status
          })
        });
      } else if (financialModalMode === "despesa") {
        await api("/admin/financeiro/despesas", {
          method: "POST",
          body: JSON.stringify(payload)
        });
      } else {
        await api("/admin/financeiro/movimentacoes", {
          method: "POST",
          body: JSON.stringify({
            ...payload,
            tipo: document.getElementById("financeiro-modal-tipo").value,
            formaPagamento: document.getElementById("financeiro-modal-pagamento").value
          })
        });
      }
      window.fecharModalFinanceiro();
      await loadFinancial();
    } catch (error) {
      reportError(error);
    } finally {
      button.disabled = false;
    }
  });

  window.financeReport = async (type) => {
    const periodMap = { diario: "diario", semanal: "semanal", mensal: "mensal" };
    if (periodMap[type]) {
      financialPeriod = periodMap[type];
      financialPage = 1;
      await loadFinancial();
      return;
    }
    alert("Relatorio anual reservado para quando houver dados historicos suficientes.");
  };

  window.financeExport = (type) => {
    if (!financialData) return;
    const rows = financialData.fluxo.map((item) => [
      formatDate(item.data),
      item.tipo,
      item.categoria,
      item.descricao,
      money(item.valor),
      item.status
    ]);
    if (type === "Excel") {
      const csv = [
        ["Data", "Tipo", "Categoria", "Descricao", "Valor", "Status"],
        ...rows
      ].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(";")).join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `financeiro-${financialPeriod}.csv`;
      link.click();
      URL.revokeObjectURL(link.href);
      return;
    }
    const printWindow = window.open("", "_blank", "width=900,height=700");
    if (!printWindow) return alert("Permita pop-ups para gerar o PDF.");
    printWindow.document.write(`
      <html><head><title>Relatorio Financeiro</title><style>
        body{font-family:Arial,sans-serif;color:#17201d;padding:28px}
        h1{margin:0 0 8px;font-size:24px} p{color:#68736f}
        .cards{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:20px 0}
        .card{border:1px solid #ddd9d0;border-radius:10px;padding:12px}
        table{width:100%;border-collapse:collapse;margin-top:16px}
        th,td{border-bottom:1px solid #ddd9d0;padding:10px;text-align:left;font-size:12px}
      </style></head><body>
        <h1>Relatorio Financeiro</h1>
        <p>Periodo: ${financialPeriod}</p>
        <div class="cards">
          <div class="card"><strong>Faturamento mes</strong><br>${money(financialData.resumo.faturamentoMes)}</div>
          <div class="card"><strong>Lucro liquido</strong><br>${money(financialData.resumo.lucroLiquido)}</div>
          <div class="card"><strong>Caixa atual</strong><br>${money(financialData.resumo.caixaAtual)}</div>
        </div>
        <table><thead><tr><th>Data</th><th>Tipo</th><th>Categoria</th><th>Descricao</th><th>Valor</th><th>Status</th></tr></thead>
        <tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table>
      </body></html>`);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
  };

  window.abrirModalAgendamentoAdmin = async () => {
    await ensureTeamSelect("ag-barbeiro-select");
    if (!services.length) services = await api("/admin/servicos");
    const serviceInput = document.getElementById("ag-servico");
    serviceInput.setAttribute("list", "servicos-opcoes");
    document.getElementById("ag-data").min = today();
    document.getElementById("modal-ag-admin").style.display = "grid";
  };
  window.fecharModalAgendamentoAdmin = () => document.getElementById("modal-ag-admin").style.display = "none";
  document.getElementById("form-ag-admin").addEventListener("submit", async (event) => {
    event.preventDefault();
    const serviceName = document.getElementById("ag-servico").value;
    const service = services.find((item) => item.nome.toLowerCase() === serviceName.toLowerCase());
    try {
      await api("/agendamentos", {
        method: "POST",
        body: JSON.stringify({
          nomeCliente: document.getElementById("ag-nome").value,
          telefone: document.getElementById("ag-tel").value,
          barbeiroId: document.getElementById("ag-barbeiro-select").value,
          servicoId: service?.id,
          servico: serviceName,
          duracao: service?.duracao || 60,
          data: document.getElementById("ag-data").value,
          hora: document.getElementById("ag-hora").value,
          preco: document.getElementById("ag-preco").value
        })
      });
      event.target.reset();
      window.fecharModalAgendamentoAdmin();
      await renderAgenda();
    } catch (error) {
      reportError(error);
    }
  });

  if (!isAdmin) {
    document.querySelectorAll("#tab-servicos .btn-primary, #tab-equipe .btn-primary, #form-horarios button, #tab-horarios .card-form:nth-child(2) button").forEach((button) => button.style.display = "none");
    document.querySelectorAll("#tab-horarios .specific-block-card").forEach((card) => {
      if (card.querySelector("#data-bloquear")) card.style.display = "none";
    });
  }

  await loadDashboard();
});
