import type { ConfigProviderProps } from "antd";

type ShowEffect = NonNullable<NonNullable<ConfigProviderProps["wave"]>["showEffect"]>;

/**
 * The suite's click effect, in place of antd's outline wave: a ripple from
 * where the click landed on buttons and tags, a soft ring on small controls
 * (switches, checkboxes, radios). Styled by src/app/motion.css.
 *
 * A keyboard "click" has no position (event.detail is 0), so its ripple
 * starts from the middle. Nothing at all for anyone who asks their system
 * for less motion.
 */
export const showRipple: ShowEffect = (element, { event, component }) => {
  if (typeof window === "undefined") return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  if (component !== "Button" && component !== "Tag") {
    element.classList.remove("tw-pulse");
    // Restart the animation if it's still running from a quick second click.
    void element.offsetWidth;
    element.classList.add("tw-pulse");
    element.addEventListener("animationend", () => element.classList.remove("tw-pulse"), { once: true });
    return;
  }

  const rect = element.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height) * 2.2;
  const fromPointer = event && event.detail > 0;
  const x = (fromPointer ? event.clientX - rect.left : rect.width / 2) - size / 2;
  const y = (fromPointer ? event.clientY - rect.top : rect.height / 2) - size / 2;

  const ripple = document.createElement("span");
  ripple.className = "tw-ripple";
  ripple.style.width = `${size}px`;
  ripple.style.height = `${size}px`;
  ripple.style.left = `${x}px`;
  ripple.style.top = `${y}px`;
  element.appendChild(ripple);
  ripple.addEventListener("animationend", () => ripple.remove(), { once: true });
};
