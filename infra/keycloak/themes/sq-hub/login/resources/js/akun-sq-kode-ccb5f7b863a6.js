/* Akun SQ: six visible slots for a six-digit code (HUB-IMPL-015).
   The field stays one ordinary input with its own name and autocomplete, so the form posts exactly what it
   posted before, and paste, the phone's "code from messages" suggestion and screen readers keep working. The
   slots are a picture of its value, drawn beside it. Without this script the plain field is still there. */
(function () {
  "use strict";
  var LENGTH = 6;
  var FIELDS = "#kc-otp-login-form #otp, #kc-totp-settings-form #totp, #kc-otp-code-form #code";

  function enhance(input) {
    var control = input.closest(".pf-v5-c-form-control");
    if (!control || control.classList.contains("sq-code")) return;

    var slots = document.createElement("span");
    slots.className = "sq-code__slots";
    slots.setAttribute("aria-hidden", "true");
    var cells = [];
    for (var i = 0; i < LENGTH; i += 1) {
      var cell = document.createElement("span");
      cell.className = "sq-code__slot";
      slots.appendChild(cell);
      cells.push(cell);
    }
    control.classList.add("sq-code");
    control.appendChild(slots);

    function draw() {
      var value = input.value;
      var focused = document.activeElement === input;
      var all = focused && value.length > 0 && input.selectionStart === 0 && input.selectionEnd === value.length;
      cells.forEach(function (cell, index) {
        cell.textContent = value.charAt(index);
        cell.classList.toggle("is-filled", index < value.length);
        cell.classList.toggle("is-selected", all && index < value.length);
        cell.classList.toggle("is-active", focused && !all && index === Math.min(value.length, LENGTH - 1));
      });
    }

    function clean() {
      // "123 456" and "123-456" are how apps show or copy the code; only the digits are the code.
      var digits = input.value.replace(/\D/g, "").slice(0, LENGTH);
      if (digits !== input.value) input.value = digits;
      draw();
    }

    // The text caret is not drawn, so it may only be where the reader sees it: after the last digit.
    // Selecting everything stays possible, to type a new code over the old one.
    function settle() {
      if (document.activeElement !== input) return;
      var end = input.value.length;
      var all = input.selectionStart === 0 && input.selectionEnd === end;
      if (!all && (input.selectionStart !== end || input.selectionEnd !== end)) input.setSelectionRange(end, end);
      draw();
    }

    input.addEventListener("input", function (event) {
      if (!event.isComposing) clean();
    });
    input.addEventListener("compositionend", clean);
    // A whole code pasted over a half-typed one replaces it. Appended and cut at six it would be a wrong code
    // that looks finished.
    input.addEventListener("paste", function (event) {
      var digits = ((event.clipboardData && event.clipboardData.getData("text")) || "").replace(/\D/g, "");
      if (digits.length !== LENGTH) return;
      event.preventDefault();
      input.value = digits;
      settle();
      draw();
    });
    input.addEventListener("change", clean);
    input.addEventListener("focus", draw);
    input.addEventListener("blur", draw);
    document.addEventListener("selectionchange", settle);
    window.addEventListener("pageshow", clean);
    clean();
  }

  function start() {
    Array.prototype.forEach.call(document.querySelectorAll(FIELDS), enhance);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
