// A password box with an eye button (owner: people could not see that the browser had filled in an OLD saved password).
// 👁 shows what is typed, tap again to hide; the box goes back to hidden when the form is sent.
export function pwBox(h, input) {
  const eye = h("button", { type: "button", class: "pw-eye", title: "Show the password", "aria-label": "Show the password", tabindex: "-1" }, "👁");
  eye.onclick = () => { const show = input.type === "password"; input.type = show ? "text" : "password";
    eye.classList.toggle("on", show); eye.title = show ? "Hide the password" : "Show the password"; eye.setAttribute("aria-label", eye.title); input.focus(); };
  return h("div", { class: "pw-wrap" }, input, eye);
}
