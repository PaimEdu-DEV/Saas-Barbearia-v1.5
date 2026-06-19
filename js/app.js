import { api, BARBEARIA_SLUG } from "./api.js";
import { getUsuarioAtual, logoutUsuario } from "./auth.js";

document.addEventListener("DOMContentLoaded", async () => {
  let usuario = await getUsuarioAtual();
  let servicoSelecionado;
  let barbeiroSelecionado;
  let horarioSelecionado;
  let dataSelecionada;
  let diasDisponiveis = [];
  let horariosDoDia = [];
  let periodoSelecionado = "manha";
  let mesCalendarioMobile = null;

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
    modal.dataset.step = id;
    document.querySelectorAll(".booking-progress span").forEach((item, index) => {
      const activeIndex = id === "step-barbeiro" ? 0 : id === "step-horario" ? 1 : 2;
      item.classList.toggle("active", index <= activeIndex);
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
          <span class="avatar-barbeiro">${barber.fotoUrl ? `<img src="${barber.fotoUrl}" alt="${barber.nome}">` : '<i class="fa-solid fa-scissors"></i>'}</span>
          <strong>${barber.nome}</strong>
          <span class="estrelas-barbeiro">${barber.media ? `<i class="fa-solid fa-star"></i> ${barber.media.toFixed(1)}` : "Sem avaliacoes"}</span>`;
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

  function formatMonthTitle(value) {
    const date = new Date(`${value}T12:00:00`);
    return new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(date);
  }

  function availabilityClass(item, maxSlots) {
    if (item.status !== "disponivel" || item.horariosDisponiveis <= 0) return "unavailable";
    return item.horariosDisponiveis >= Math.ceil(maxSlots * 0.55) ? "high" : "medium";
  }

  function availabilityLabel(item, level) {
    if (item.status === "bloqueado") return "Fechado";
    if (item.horariosDisponiveis <= 0) return "Sem horario";
    return level === "high" ? "Livre" : "Poucos";
  }

  function isMobileBooking() {
    return window.matchMedia("(max-width: 640px)").matches;
  }

  function dateToKey(date) {
    return date.toLocaleDateString("en-CA");
  }

  function monthKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  }

  function addMonths(date, amount) {
    return new Date(date.getFullYear(), date.getMonth() + amount, 1, 12);
  }

  function renderMobileCalendar(maxSlots) {
    const list = document.getElementById("lista-datas-disponiveis");
    const byDate = new Map(diasDisponiveis.map((item) => [item.data, item]));
    const firstDate = diasDisponiveis[0] ? new Date(`${diasDisponiveis[0].data}T12:00:00`) : new Date();
    const lastDate = diasDisponiveis.at(-1) ? new Date(`${diasDisponiveis.at(-1).data}T12:00:00`) : addMonths(firstDate, 3);
    const minMonth = new Date(firstDate.getFullYear(), firstDate.getMonth(), 1, 12);
    const maxMonth = new Date(lastDate.getFullYear(), lastDate.getMonth(), 1, 12);
    if (!mesCalendarioMobile) mesCalendarioMobile = minMonth;

    const currentMonth = mesCalendarioMobile;
    const firstOfMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1, 12);
    const lastOfMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 0, 12);
    const canPrev = monthKey(addMonths(currentMonth, -1)) >= monthKey(minMonth);
    const canNext = monthKey(addMonths(currentMonth, 1)) <= monthKey(maxMonth);

    list.innerHTML = `
      <div class="mobile-calendar">
        <div class="mobile-calendar-head">
          <h3>${formatMonthTitle(dateToKey(firstOfMonth))}</h3>
          <div>
            <button type="button" class="mobile-month-nav" data-month="-1" aria-label="Mes anterior" ${canPrev ? "" : "disabled"}><i class="fa-solid fa-chevron-left"></i></button>
            <button type="button" class="mobile-month-nav" data-month="1" aria-label="Proximo mes" ${canNext ? "" : "disabled"}><i class="fa-solid fa-chevron-right"></i></button>
          </div>
        </div>
        <div class="mobile-weekdays"><span>Dom.</span><span>Seg.</span><span>Ter.</span><span>Qua.</span><span>Qui.</span><span>Sex.</span><span>Sab.</span></div>
        <div class="mobile-month-grid"></div>
      </div>`;

    list.querySelectorAll(".mobile-month-nav").forEach((button) => {
      button.addEventListener("click", () => {
        mesCalendarioMobile = addMonths(mesCalendarioMobile, Number(button.dataset.month));
        renderMobileCalendar(maxSlots);
      });
    });

    const grid = list.querySelector(".mobile-month-grid");
    for (let empty = 0; empty < firstOfMonth.getDay(); empty += 1) {
      grid.appendChild(document.createElement("span"));
    }

    for (let day = 1; day <= lastOfMonth.getDate(); day += 1) {
      const date = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), day, 12);
      const key = dateToKey(date);
      const item = byDate.get(key) || { data: key, horariosDisponiveis: 0, status: "indisponivel" };
      const level = availabilityClass(item, maxSlots);
      const button = document.createElement("button");
      button.type = "button";
      button.className = `mobile-day-button ${item.status} availability-${level}`;
      button.disabled = level === "unavailable";
      button.dataset.date = key;
      button.innerHTML = `<span>${day}</span><i></i>`;
      button.addEventListener("click", () => selectAvailableDate(key, button));
      grid.appendChild(button);
    }
  }

  function renderDesktopDateStrip(dates, maxSlots) {
    const list = document.getElementById("lista-datas-disponiveis");
    const monthTitle = document.createElement("h3");
    monthTitle.className = "booking-month-title";
    monthTitle.textContent = dates[0] ? formatMonthTitle(dates[0].data) : "";
    list.appendChild(monthTitle);
    const strip = document.createElement("div");
    strip.className = "date-strip-wrap";
    strip.innerHTML = `
      <button type="button" class="date-nav-button" aria-label="Dias anteriores"><i class="fa-solid fa-chevron-left"></i></button>
      <div class="date-strip"></div>
      <button type="button" class="date-nav-button" aria-label="Proximos dias"><i class="fa-solid fa-chevron-right"></i></button>`;
    const rail = strip.querySelector(".date-strip");
    strip.querySelectorAll(".date-nav-button").forEach((navButton, index) => {
      navButton.addEventListener("click", () => rail.scrollBy({ left: index === 0 ? -360 : 360, behavior: "smooth" }));
    });
    rail.addEventListener("scroll", () => {
      const firstVisible = [...rail.querySelectorAll(".available-date-button")].find((button) => button.offsetLeft + button.offsetWidth > rail.scrollLeft + 10);
      if (firstVisible) monthTitle.textContent = formatMonthTitle(firstVisible.dataset.date);
    });
    dates.forEach((item) => {
      const formatted = formatAvailableDate(item.data);
      const button = document.createElement("button");
      button.type = "button";
      const level = availabilityClass(item, maxSlots);
      button.className = `available-date-button ${item.status} availability-${level}`;
      button.disabled = level === "unavailable";
      button.dataset.date = item.data;
      button.innerHTML = `
        <span>${formatted.weekday}</span>
        <strong>${formatted.day}</strong>
        <small>${formatted.month}</small>
        <i>${availabilityLabel(item, level)}</i>`;
      button.addEventListener("click", () => selectAvailableDate(item.data, button));
      rail.appendChild(button);
    });
    list.appendChild(strip);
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
      diasDisponiveis = dates;
      list.innerHTML = "";
      total.textContent = `${dates.length} dias`;
      if (!dates.length) {
        empty.textContent = "Nao foi possivel montar o calendario deste profissional.";
        empty.style.display = "block";
      }
      const maxSlots = Math.max(...dates.map((item) => item.horariosDisponiveis), 1);
      mesCalendarioMobile = dates[0] ? new Date(`${dates[0].data}T12:00:00`) : new Date();
      if (isMobileBooking()) renderMobileCalendar(maxSlots);
      else renderDesktopDateStrip(dates, maxSlots);
    } catch (error) {
      showError(list, error);
    }
  }

  function timeToMinutes(value) {
    const [hour, minute] = value.split(":").map(Number);
    return hour * 60 + minute;
  }

  function periodForTime(time) {
    const minutes = timeToMinutes(time);
    if (minutes < 12 * 60) return "manha";
    if (minutes < 18 * 60) return "tarde";
    return "noite";
  }

  function renderPeriodTabs() {
    const labels = { manha: "Manha", tarde: "Tarde", noite: "Noite" };
    const periods = document.getElementById("periodos-horario");
    periods.innerHTML = "";
    Object.entries(labels).forEach(([key, label]) => {
      const count = horariosDoDia.filter((time) => periodForTime(time) === key).length;
      const button = document.createElement("button");
      button.type = "button";
      button.className = `period-button${periodoSelecionado === key ? " selected" : ""}`;
      button.disabled = count === 0;
      button.textContent = label;
      button.addEventListener("click", () => {
        periodoSelecionado = key;
        horarioSelecionado = null;
        renderPeriodTabs();
        renderTimes();
      });
      periods.appendChild(button);
    });
  }

  function renderTimes() {
    const grid = document.getElementById("grid-horarios");
    const empty = document.getElementById("msg-sem-horario");
    const summary = document.getElementById("resumo-horario");
    const continueButton = document.getElementById("btn-continuar-horario");
    const mobile = isMobileBooking();
    const periodTimes = mobile ? horariosDoDia : horariosDoDia.filter((time) => periodForTime(time) === periodoSelecionado);
    continueButton.textContent = isMobileBooking() ? "Reservar" : "Continuar";
    grid.innerHTML = `
      <button type="button" class="time-nav-button" aria-label="Horarios anteriores"><i class="fa-solid fa-chevron-left"></i></button>
      <div class="time-strip"></div>
      <button type="button" class="time-nav-button" aria-label="Proximos horarios"><i class="fa-solid fa-chevron-right"></i></button>`;
    const rail = grid.querySelector(".time-strip");
    grid.querySelectorAll(".time-nav-button").forEach((navButton, index) => {
      navButton.addEventListener("click", () => rail.scrollBy({ left: index === 0 ? -280 : 280, behavior: "smooth" }));
    });
    empty.style.display = periodTimes.length ? "none" : "block";
    empty.textContent = "Nenhum horario neste periodo.";
    summary.style.display = "none";
    continueButton.disabled = true;
    if (!periodTimes.length) return;
    periodTimes.forEach((time) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn-horario";
      button.textContent = time;
      button.addEventListener("click", () => {
        horarioSelecionado = time;
        document.querySelectorAll(".btn-horario").forEach((item) => item.classList.toggle("selecionado", item === button));
        summary.style.display = "flex";
        summary.innerHTML = `<div><strong>${servicoSelecionado.nome}</strong><span>${time} - ${servicoSelecionado.duracao} min</span></div><div><small>Total</small><strong>${money(servicoSelecionado.preco)}</strong></div>`;
        continueButton.disabled = false;
      });
      rail.appendChild(button);
    });
  }

  async function selectAvailableDate(data, button) {
    dataSelecionada = data;
    horarioSelecionado = null;
    document.getElementById("data-agendamento").value = data;
    document.querySelectorAll(".available-date-button, .mobile-day-button").forEach((item) => item.classList.toggle("selected", item === button));
    if (!data || !barbeiroSelecionado) return;
    const container = document.getElementById("container-horarios");
    const grid = document.getElementById("grid-horarios");
    const empty = document.getElementById("msg-sem-horario");
    container.style.display = "block";
    grid.innerHTML = '<p style="color:var(--gold);">Calculando...</p>';
    empty.style.display = "none";
    document.getElementById("resumo-horario").style.display = "none";
    document.getElementById("btn-continuar-horario").disabled = true;
    try {
      const slots = await api(`/public/horarios?slug=${BARBEARIA_SLUG}&data=${data}&barbeiroId=${barbeiroSelecionado.id}`);
      horariosDoDia = slots;
      if (!slots.length) {
        empty.textContent = "Nenhum horario disponivel neste dia.";
        empty.style.display = "block";
      }
      periodoSelecionado = ["manha", "tarde", "noite"].find((period) => slots.some((time) => periodForTime(time) === period)) || "manha";
      renderPeriodTabs();
      renderTimes();
    } catch (error) {
      showError(grid, error);
    }
  }

  function confirmStep() {
    if (!horarioSelecionado) return;
    const data = dataSelecionada;
    document.getElementById("resumo-agendamento").innerHTML = `
      <strong>${servicoSelecionado.nome}</strong>
      <span>Barbeiro: ${barbeiroSelecionado.nome}</span>
      <span>Data: ${data.split("-").reverse().join("/")} as ${horarioSelecionado}</span>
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
      usuario = await getUsuarioAtual("client");
      if (!usuario) {
        window.location.href = "login.html";
        return;
      }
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

  document.getElementById("btn-continuar-horario").addEventListener("click", confirmStep);

  function createReviewModal() {
    if (document.getElementById("modal-avaliacao-cliente")) return;
    document.body.insertAdjacentHTML("beforeend", `
      <div id="modal-avaliacao-cliente" class="modal-overlay review-popover" style="display:none;">
        <div class="modal-box">
          <div class="modal-header">
            <div><small>Atendimento concluido</small><h2>Avalie seu barbeiro</h2></div>
            <button class="modal-fechar" id="fechar-avaliacao-cliente" aria-label="Fechar">&times;</button>
          </div>
          <p class="review-copy">Como foi seu atendimento com <strong id="review-barbeiro-nome"></strong>?</p>
          <div class="estrelas-container review-stars">
            <button class="estrela-btn" data-nota="1">&#9733;</button>
            <button class="estrela-btn" data-nota="2">&#9733;</button>
            <button class="estrela-btn" data-nota="3">&#9733;</button>
            <button class="estrela-btn" data-nota="4">&#9733;</button>
            <button class="estrela-btn" data-nota="5">&#9733;</button>
          </div>
          <textarea id="review-comentario" class="review-textarea" placeholder="Comentario opcional"></textarea>
          <button id="btn-enviar-review" class="btn-primary btn-full">Enviar avaliacao</button>
        </div>
      </div>`);
  }

  async function showPendingReview() {
    if (!usuario || usuario.role !== "cliente") return;
    createReviewModal();
    const appointments = await api("/me/agendamentos");
    const pending = appointments.find((appointment) => appointment.podeAvaliar && !appointment.avaliado && !localStorage.getItem(`barbearia_review_dismissed_${appointment.id}`));
    if (!pending) return;
    const modalReview = document.getElementById("modal-avaliacao-cliente");
    let selectedScore = 0;
    document.getElementById("review-barbeiro-nome").textContent = pending.barbeiroNome;
    document.getElementById("review-comentario").value = "";
    modalReview.querySelectorAll(".estrela-btn").forEach((button) => {
      button.classList.remove("ativa");
      button.onclick = () => {
        selectedScore = Number(button.dataset.nota);
        modalReview.querySelectorAll(".estrela-btn").forEach((star) => star.classList.toggle("ativa", Number(star.dataset.nota) <= selectedScore));
      };
    });
    document.getElementById("fechar-avaliacao-cliente").onclick = () => {
      localStorage.setItem(`barbearia_review_dismissed_${pending.id}`, "1");
      modalReview.style.display = "none";
    };
    document.getElementById("btn-enviar-review").onclick = async () => {
      if (!selectedScore) return alert("Selecione uma nota.");
      await api("/avaliacoes", {
        method: "POST",
        body: JSON.stringify({
          agendamentoId: pending.id,
          nota: selectedScore,
          comentario: document.getElementById("review-comentario").value.trim()
        })
      });
      localStorage.removeItem(`barbearia_review_dismissed_${pending.id}`);
      modalReview.style.display = "none";
      alert("Avaliacao enviada. Obrigado!");
    };
    modalReview.style.display = "grid";
  }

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
  showPendingReview().catch(console.error);
});
