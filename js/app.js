import { api, BARBEARIA_SLUG } from "./api.js";
import { getUsuarioAtual, logoutUsuario } from "./auth.js";

document.addEventListener("DOMContentLoaded", async () => {
  let usuario = await getUsuarioAtual();
  let servicoSelecionado;
  let barbeiroSelecionado;
  let horarioSelecionado;
  let dataSelecionada;

  const nav = document.getElementById("nav-cliente");
  if (usuario) {
    nav.innerHTML = `
      <span class="nav-user-name">Ola, ${usuario.nome.split(" ")[0]}</span>
      ${usuario.role === "admin" || usuario.role === "barbeiro" ? '<a href="dashboard.html" class="btn-outline">Painel</a>' : '<a href="meus-agendamentos.html" class="btn-outline">Meus horarios</a>'}
      <button id="btn-sair" class="btn-outline">Sair</button>`;
    document.getElementById("btn-sair").addEventListener("click", logoutUsuario);
  }

  const modal = document.getElementById("modal-agendamento");
  const listaServicos = document.getElementById("lista-servicos");

  function money(value) {
    return Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  }

  function showStep(id) {
    ["step-barbeiro", "step-horario", "step-confirmar"].forEach((step) => {
      document.getElementById(step).style.display = step === id ? "block" : "none";
    });
  }

  function showError(container, error) {
    container.innerHTML = `<p style="color:#ef4444;text-align:center;">${error.message}</p>`;
  }

  async function loadConfig() {
    const config = await api(`/public/config?slug=${BARBEARIA_SLUG}`);
    document.title = `${config.Nome} | Agendamento`;
    document.documentElement.style.setProperty("--gold", config.CorPrimaria);
  }

  async function loadServices() {
    try {
      const services = await api(`/public/servicos?slug=${BARBEARIA_SLUG}`);
      listaServicos.innerHTML = services.length ? "" : "<p>Nenhum servico disponivel.</p>";
      services.forEach((service) => {
        const card = document.createElement("article");
        card.className = "card-barbeiro";
        card.innerHTML = `
          <div class="info-barbeiro">
            <h4>${service.nome}</h4>
            <p class="service-price"><strong>${money(service.preco)}</strong></p>
            <p class="text-muted service-duration"><i class="fa-regular fa-clock"></i> ${service.duracao} minutos</p>
            <button class="btn-primary btn-full">Escolher servico <i class="fa-solid fa-arrow-right"></i></button>
          </div>`;
        card.querySelector("button").addEventListener("click", () => openBooking(service));
        listaServicos.appendChild(card);
      });
    } catch (error) {
      showError(listaServicos, error);
    }
  }

  async function openBooking(service) {
    servicoSelecionado = service;
    barbeiroSelecionado = null;
    horarioSelecionado = null;
    showStep("step-barbeiro");
    document.getElementById("info-servico-step1").innerHTML =
      `<strong>${service.nome}</strong><span>${money(service.preco)} · ${service.duracao} min</span>`;
    modal.style.display = "flex";

    const container = document.getElementById("lista-barbeiros-modal");
    container.innerHTML = '<p style="color:var(--gold);text-align:center;">Carregando...</p>';
    try {
      const barbers = await api(`/public/barbeiros?slug=${BARBEARIA_SLUG}`);
      container.innerHTML = "";
      barbers.forEach((barber) => {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "card-barbeiro-modal";
        card.innerHTML = `
          <span class="avatar-barbeiro"><i class="fa-solid fa-scissors"></i></span>
          <strong>${barber.nome}</strong>
          <span class="estrelas-barbeiro">${barber.media ? `Nota ${barber.media.toFixed(1)} (${barber.totalAvaliacoes})` : "Sem avaliacoes"}</span>`;
        card.addEventListener("click", () => selectBarber(barber));
        container.appendChild(card);
      });
    } catch (error) {
      showError(container, error);
    }
  }

  function selectBarber(barber) {
    barbeiroSelecionado = barber;
    horarioSelecionado = null;
    dataSelecionada = null;
    document.getElementById("info-resumo-step2").innerHTML = `
      <strong>${servicoSelecionado.nome}</strong>
      <span>Barbeiro: ${barber.nome}</span>
      <span>${money(servicoSelecionado.preco)} · ${servicoSelecionado.duracao} min</span>`;
    const dateInput = document.getElementById("data-agendamento");
    dateInput.value = "";
    document.getElementById("container-horarios").style.display = "none";
    showStep("step-horario");
    loadAvailableDates();
  }

  function formatAvailableDate(value) {
    const date = new Date(`${value}T12:00:00`);
    return {
      weekday: new Intl.DateTimeFormat("pt-BR", { weekday: "short" }).format(date).replace(".", ""),
      day: new Intl.DateTimeFormat("pt-BR", { day: "2-digit" }).format(date),
      month: new Intl.DateTimeFormat("pt-BR", { month: "short" }).format(date).replace(".", "")
    };
  }

  async function loadAvailableDates() {
    const list = document.getElementById("lista-datas-disponiveis");
    const empty = document.getElementById("msg-sem-datas");
    const total = document.getElementById("total-dias-disponiveis");
    list.innerHTML = '<p class="dates-loading">Buscando dias livres...</p>';
    empty.style.display = "none";
    total.textContent = "";
    try {
      const dates = await api(`/public/dias-disponiveis?slug=${BARBEARIA_SLUG}&barbeiroId=${barbeiroSelecionado.id}`);
      list.innerHTML = "";
      total.textContent = `${dates.length} dias`;
      if (!dates.length) {
        empty.textContent = "Este profissional nao possui datas livres nos proximos 3 meses.";
        empty.style.display = "block";
      }
      dates.forEach((item) => {
        const formatted = formatAvailableDate(item.data);
        const button = document.createElement("button");
        button.type = "button";
        button.className = "available-date-button";
        button.innerHTML = `
          <span>${formatted.weekday}</span>
          <strong>${formatted.day}</strong>
          <small>${formatted.month}</small>
          <i>${item.horariosDisponiveis} horarios</i>`;
        button.addEventListener("click", () => selectAvailableDate(item.data, button));
        list.appendChild(button);
      });
    } catch (error) {
      showError(list, error);
    }
  }

  async function selectAvailableDate(data, button) {
    dataSelecionada = data;
    horarioSelecionado = null;
    document.getElementById("data-agendamento").value = data;
    document.querySelectorAll(".available-date-button").forEach((item) => item.classList.toggle("selected", item === button));
    if (!data || !barbeiroSelecionado) return;
    const container = document.getElementById("container-horarios");
    const grid = document.getElementById("grid-horarios");
    const empty = document.getElementById("msg-sem-horario");
    container.style.display = "block";
    grid.innerHTML = '<p style="color:var(--gold);">Calculando...</p>';
    empty.style.display = "none";
    try {
      const slots = await api(`/public/horarios?slug=${BARBEARIA_SLUG}&data=${data}&barbeiroId=${barbeiroSelecionado.id}`);
      grid.innerHTML = "";
      if (!slots.length) {
        empty.textContent = "Nenhum horario disponivel neste dia.";
        empty.style.display = "block";
      }
      slots.forEach((time) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn-horario";
        button.textContent = time;
        button.addEventListener("click", () => confirmStep(time));
        grid.appendChild(button);
      });
    } catch (error) {
      showError(grid, error);
    }
  }

  function confirmStep(time) {
    horarioSelecionado = time;
    const data = dataSelecionada;
    document.getElementById("resumo-agendamento").innerHTML = `
      <strong>${servicoSelecionado.nome}</strong>
      <span>Barbeiro: ${barbeiroSelecionado.nome}</span>
      <span>Data: ${data.split("-").reverse().join("/")} as ${time}</span>
      <span>Valor: ${money(servicoSelecionado.preco)}</span>`;

    const button = document.getElementById("btn-confirmar-ag");
    const warning = document.getElementById("aviso-login");
    if (!usuario) {
      button.style.display = "none";
      warning.style.display = "block";
    } else if (usuario.bloqueado) {
      button.style.display = "none";
      warning.style.display = "block";
      warning.innerHTML = '<p style="color:#ef4444;">Sua conta esta bloqueada. Entre em contato com a barbearia.</p>';
    } else {
      document.getElementById("nome-cliente-ag").value = usuario.nome;
      document.getElementById("tel-cliente-ag").value = usuario.whatsapp || "";
      button.style.display = "block";
      warning.style.display = "none";
    }
    showStep("step-confirmar");
  }

  document.getElementById("btn-confirmar-ag").addEventListener("click", async () => {
    const button = document.getElementById("btn-confirmar-ag");
    button.disabled = true;
    button.textContent = "Agendando...";
    try {
      await api("/agendamentos", {
        method: "POST",
        body: JSON.stringify({
          barbeiroId: barbeiroSelecionado.id,
          servicoId: servicoSelecionado.id,
          servico: servicoSelecionado.nome,
          preco: servicoSelecionado.preco,
          duracao: servicoSelecionado.duracao,
          data: dataSelecionada,
          hora: horarioSelecionado,
          nomeCliente: usuario.nome,
          telefone: usuario.whatsapp
        })
      });
      alert("Agendamento confirmado com sucesso.");
      window.fecharModal();
    } catch (error) {
      alert(error.message);
    } finally {
      button.disabled = false;
      button.textContent = "Confirmar Agendamento";
    }
  });

  window.fecharModal = () => {
    modal.style.display = "none";
    document.getElementById("data-agendamento").value = "";
    dataSelecionada = null;
    document.getElementById("container-horarios").style.display = "none";
  };
  window.voltarStep1 = () => showStep("step-barbeiro");
  modal.addEventListener("click", (event) => {
    if (event.target === modal) window.fecharModal();
  });

  try {
    await loadConfig();
  } catch (error) {
    console.error(error);
  }
  await loadServices();
});
