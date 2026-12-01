document.documentElement.classList.add("js");

const isLocalPreview = ["localhost", "127.0.0.1"].includes(window.location.hostname);
const API_BASE_URL = window.TSHIVHAIVHAI_API_URL || (isLocalPreview ? "http://localhost:4000" : null);
const menuToggle = document.querySelector(".menu-toggle");
const siteNav = document.querySelector(".site-nav");

if (menuToggle && siteNav) {
  menuToggle.addEventListener("click", () => {
    const isOpen = siteNav.classList.toggle("open");
    menuToggle.setAttribute("aria-expanded", String(isOpen));
  });

  siteNav.querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", () => {
      siteNav.classList.remove("open");
      menuToggle.setAttribute("aria-expanded", "false");
    });
  });
}

const year = document.querySelector("#current-year");
if (year) year.textContent = new Date().getFullYear();

const revealItems = document.querySelectorAll(".reveal");
if ("IntersectionObserver" in window) {
  const observer = new IntersectionObserver((entries, currentObserver) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-visible");
        currentObserver.unobserve(entry.target);
      }
    });
  }, { threshold: 0.14 });
  revealItems.forEach((item) => observer.observe(item));
} else {
  revealItems.forEach((item) => item.classList.add("is-visible"));
}

const contactForm = document.querySelector("#contact-form");
const formStatus = document.querySelector("#form-status");

function setFormStatus(message, type = "") {
  if (!formStatus) return;
  formStatus.textContent = message;
  formStatus.className = `form-status ${type}`.trim();
}

if (new URLSearchParams(window.location.search).get("enquiry") === "sent") {
  setFormStatus("Thank you. Your enquiry has been sent and will be reviewed shortly.", "success");
}

if (contactForm) {
  contactForm.addEventListener("submit", async (event) => {
    const submitButton = contactForm.querySelector("button[type='submit']");

    if (!API_BASE_URL && contactForm.dataset.delivery === "formsubmit") {
      setFormStatus("Submitting your enquiry...");
      return;
    }

    event.preventDefault();
    const formData = new FormData(contactForm);
    const payload = Object.fromEntries(formData.entries());

    if (!API_BASE_URL) {
      setFormStatus("The public enquiry channel is being connected. Official contact details will be added here before launch.", "error");
      return;
    }

    submitButton.disabled = true;
    submitButton.setAttribute("aria-busy", "true");
    setFormStatus("Sending your enquiry…");

    try {
      const response = await fetch(`${API_BASE_URL}/api/contact`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || "The enquiry could not be sent.");

      contactForm.reset();
      setFormStatus("Thank you. Your enquiry has been received by the local development service.", "success");
    } catch (error) {
      setFormStatus(`${error.message} Start the backend with “npm start” or connect the form to the official production contact service before launch.`, "error");
    } finally {
      submitButton.disabled = false;
      submitButton.removeAttribute("aria-busy");
    }
  });
}
