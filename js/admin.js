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
  document.getElementById("topbar-usuario").textContent = `${user.nome} · ${isAdmin ? "Administrador" : "Funcionario"}`;
  window.adminLogout = logoutUsuario;

  const money = (value) => Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const formatDate = (value) => value?.split("-").reverse().join("/") || "-";
  const today = () => new Date().toLocaleDateString("en-CA");
  let clients = [];
  let team = [];
  let services = [];
  let serviceBeingEdited = null;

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
        row.innerHTML = `
          <td>${item.hora}</td><td>${item.nomeCliente}</td><td>${item.servico}</td><td>${item.barbeiroNome}</td>
          <td><span class="badge-status ${item.status.toLowerCase()}">${item.status}</span></td>
          <td class="actions-column"><div class="table-actions">
            <button class="btn-icon complete" title="Concluir">OK</button>
            <button class="btn-icon delete" title="Cancelar">X</button>
          </div></td>`;
        row.querySelector(".complete").addEventListener("click", () => updateStatus(item.id, "Concluido"));
        row.querySelector(".delete").addEventListener("click", () => updateStatus(item.id, "Cancelado"));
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
      document.getElementById("data-bloquear").min = today();
      document.querySelectorAll("#form-horarios input, #data-bloquear, #motivo-bloqueio").forEach((field) => {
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
          almocoFim: document.getElementById("almoco-fim").value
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
      const body = document.getElementById("lista-equipe");
      body.innerHTML = "";
      team.forEach((person) => {
        const row = document.createElement("tr");
        row.innerHTML = `<td><div class="team-person"><span class="team-avatar">${person.fotoUrl ? `<img src="${person.fotoUrl}" alt="">` : '<i class="fa-solid fa-user"></i>'}</span><strong>${person.nome}</strong></div></td><td>${person.email}</td><td><span class="badge ${person.role}">${person.role}</span></td>
          <td>${person.media ? `${person.media.toFixed(1)} (${person.totalAvaliacoes})` : "Sem avaliacoes"}</td>
          <td class="actions-column">${isAdmin && person.role === "barbeiro" ? '<button class="btn-icon delete">Remover</button>' : "-"}</td>`;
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

  window.abrirModalBarbeiro = () => {
    if (isAdmin) document.getElementById("modal-barbeiro").style.display = "grid";
  };
  window.fecharModalBarbeiro = () => document.getElementById("modal-barbeiro").style.display = "none";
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
      await api("/admin/equipe", {
        method: "POST",
        body: JSON.stringify({
          nome: document.getElementById("barb-nome").value,
          email: document.getElementById("barb-email").value,
          senha: document.getElementById("barb-senha").value,
          whatsapp: document.getElementById("barb-tel").value,
          fotoUrl: barberPhotoData
        })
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
