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

      appointments.forEach((appointment) => {
        const card = document.createElement("article");
        card.className = "card-agendamento";
        card.innerHTML = `
          <div class="ag-info">
            <strong>${appointment.servico}</strong>
            <span>Barbeiro: ${appointment.barbeiroNome}</span>
            <span>${appointment.data.split("-").reverse().join("/")} as ${appointment.hora}</span>
            <span>${money(appointment.preco)}</span>
          </div>
          <div>
            <span class="badge-status ${statusClass(appointment.status)}">${appointment.status}</span>
            ${appointment.status === "Confirmado" ? '<button class="btn-outline cancel-booking" style="display:block;margin-top:8px;padding:6px 10px;">Cancelar</button>' : ""}
          </div>`;
        card.querySelector(".cancel-booking")?.addEventListener("click", async () => {
          if (!confirm("Cancelar este agendamento?")) return;
          try {
            await api(`/me/agendamentos/${appointment.id}/cancelar`, { method: "PATCH" });
            await loadAppointments();
          } catch (error) {
            alert(error.message);
          }
        });
        list.appendChild(card);

        if (appointment.status === "Concluido" && !appointment.avaliado) {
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

  window.fecharModalAvaliacao = () => {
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
      window.fecharModalAvaliacao();
      await loadAppointments();
      alert("Avaliacao enviada. Obrigado!");
    } catch (error) {
      alert(error.message);
    } finally {
      button.disabled = false;
    }
  });

  await loadAppointments();
});
