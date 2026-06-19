import { api } from "./api.js";
import { getUsuarioAtual, logoutUsuario } from "./auth.js";

document.addEventListener("DOMContentLoaded", async () => {
  const usuario = await getUsuarioAtual();
  if (!usuario) {
    window.location.href = "login.html";
    return;
  }

  window.sair = logoutUsuario;
  const navName = document.getElementById("nav-nome");
  if (navName) navName.textContent = `Ola, ${usuario.nome.split(" ")[0]}`;

  let agendamentoParaAvaliar = null;
  let agendamentoParaCancelar = null;

  function money(value) {
    return Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  }

  function statusClass(status) {
    return status.toLowerCase().replace("concluido", "concluido");
  }

  async function loadAppointments() {
    const list = document.getElementById("lista-meus-agendamentos");
    const pending = document.getElementById("lista-pendentes-avaliacao");
    list.innerHTML = '<p style="text-align:center;color:var(--gold);">Carregando...</p>';
    pending.innerHTML = "";
    try {
      const appointments = await api("/me/agendamentos");
      list.innerHTML = appointments.length ? "" : '<p style="text-align:center;">Nenhum agendamento encontrado.</p>';
      let totalPending = 0;

      const pendingForPopup = appointments.find((appointment) => appointment.podeAvaliar && !appointment.avaliado && !localStorage.getItem(`barbearia_review_dismissed_${appointment.id}`));

      appointments.forEach((appointment) => {
        const card = document.createElement("article");
        card.className = "card-agendamento";
        const cancelSource = appointment.status === "Cancelado" && appointment.canceladoPelaBarbearia
          ? `<span class="cancel-source">Cancelado por ${appointment.barbeariaNome || "barbearia"}</span>`
          : "";
        card.innerHTML = `
          <div class="ag-info">
            <strong>${appointment.servico}</strong>
            <span>Barbeiro: ${appointment.barbeiroNome}</span>
            <span>${appointment.data.split("-").reverse().join("/")} as ${appointment.hora}</span>
            <span>${money(appointment.preco)}</span>
            ${cancelSource}
          </div>
          <div>
            <span class="badge-status ${statusClass(appointment.status)}">${appointment.status}</span>
            ${appointment.status === "Confirmado" ? '<button class="btn-outline cancel-booking" style="display:block;margin-top:8px;padding:6px 10px;">Cancelar</button>' : ""}
          </div>`;
        card.querySelector(".cancel-booking")?.addEventListener("click", () => openCancellation(appointment));
        list.appendChild(card);

        if (appointment.podeAvaliar && !appointment.avaliado) {
          totalPending += 1;
          const review = document.createElement("article");
          review.className = "card-avaliacao-pendente";
          review.innerHTML = `
            <div><strong>${appointment.servico}</strong><span style="color:var(--text-muted);font-size:.9rem;">com ${appointment.barbeiroNome}</span></div>
            <button class="btn-primary">Avaliar</button>`;
          review.querySelector("button").addEventListener("click", () => openReview(appointment));
          pending.appendChild(review);
        }
      });

      if (!totalPending) {
        pending.innerHTML = '<p style="text-align:center;color:var(--text-muted);">Nenhuma avaliacao pendente.</p>';
      }
      if (pendingForPopup) openReview(pendingForPopup);
    } catch (error) {
      list.innerHTML = `<p style="text-align:center;color:#ef4444;">${error.message}</p>`;
    }
  }

  function openReview(appointment) {
    agendamentoParaAvaliar = appointment;
    document.getElementById("avaliacao-barbeiro-nome").textContent = appointment.barbeiroNome;
    document.getElementById("avaliacao-comentario").value = "";
    document.getElementById("nota-selecionada").value = "";
    document.querySelectorAll(".estrela-btn").forEach((star) => star.classList.remove("ativa"));
    document.getElementById("modal-avaliacao").style.display = "flex";
  }

  function openCancellation(appointment) {
    agendamentoParaCancelar = appointment;
    document.getElementById("motivo-cancelamento").value = "";
    document.getElementById("modal-cancelamento").style.display = "grid";
  }

  window.fecharModalCancelamento = () => {
    agendamentoParaCancelar = null;
    document.getElementById("modal-cancelamento").style.display = "none";
  };

  window.fecharModalAvaliacao = () => {
    if (agendamentoParaAvaliar) {
      localStorage.setItem(`barbearia_review_dismissed_${agendamentoParaAvaliar.id}`, "1");
    }
    agendamentoParaAvaliar = null;
    document.getElementById("modal-avaliacao").style.display = "none";
  };

  document.querySelectorAll(".estrela-btn").forEach((button) => {
    button.addEventListener("click", () => {
      const score = Number(button.dataset.nota);
      document.getElementById("nota-selecionada").value = score;
      document.querySelectorAll(".estrela-btn").forEach((star) => {
        star.classList.toggle("ativa", Number(star.dataset.nota) <= score);
      });
    });
  });

  document.getElementById("btn-enviar-avaliacao").addEventListener("click", async () => {
    const nota = Number(document.getElementById("nota-selecionada").value);
    if (!nota) return alert("Selecione uma nota.");
    const button = document.getElementById("btn-enviar-avaliacao");
    button.disabled = true;
    try {
      await api("/avaliacoes", {
        method: "POST",
        body: JSON.stringify({
          agendamentoId: agendamentoParaAvaliar.id,
          nota,
          comentario: document.getElementById("avaliacao-comentario").value.trim()
        })
      });
      localStorage.removeItem(`barbearia_review_dismissed_${agendamentoParaAvaliar.id}`);
      agendamentoParaAvaliar = null;
      document.getElementById("modal-avaliacao").style.display = "none";
      await loadAppointments();
      alert("Avaliacao enviada. Obrigado!");
    } catch (error) {
      alert(error.message);
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("btn-confirmar-cancelamento").addEventListener("click", async () => {
    if (!agendamentoParaCancelar) return;
    const button = document.getElementById("btn-confirmar-cancelamento");
    button.disabled = true;
    button.textContent = "Cancelando...";
    try {
      await api(`/me/agendamentos/${agendamentoParaCancelar.id}/cancelar`, {
        method: "PATCH",
        body: JSON.stringify({ motivo: document.getElementById("motivo-cancelamento").value.trim() })
      });
      window.fecharModalCancelamento();
      await loadAppointments();
    } catch (error) {
      alert(error.message);
    } finally {
      button.disabled = false;
      button.textContent = "Confirmar cancelamento";
    }
  });

  await loadAppointments();
});
