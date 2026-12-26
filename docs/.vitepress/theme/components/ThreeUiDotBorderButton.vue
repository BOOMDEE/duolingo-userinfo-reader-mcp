<!--
  Adapted from ThreeUI Community "Dot Border Button".
  Source: https://github.com/MengTo/threeui/blob/main/src/shaders/neuform-isolated/sources/dot-border-button.html
  License: MIT (Copyright (c) 2026 Meng To)
  This Vue adaptation keeps a native button for keyboard, form, and screen-reader semantics.
-->
<script setup lang="ts">
withDefaults(defineProps<{
  disabled?: boolean;
  variant?: "brand" | "neutral";
  type?: "button" | "submit" | "reset";
}>(), {
  disabled: false,
  variant: "brand",
  type: "button",
});
</script>

<template>
  <span
    class="dot-border-button"
    :class="`dot-border-button--${variant}`"
    style="--dot-size: 6px; --line-weight: 1px; --line-distance: .35rem .55rem; --animation-speed: .35s;"
  >
    <span class="line horizontal top" aria-hidden="true"></span>
    <span class="line vertical right" aria-hidden="true"></span>
    <span class="line horizontal bottom" aria-hidden="true"></span>
    <span class="line vertical left" aria-hidden="true"></span>
    <span class="dot top left" aria-hidden="true"></span>
    <span class="dot top right" aria-hidden="true"></span>
    <span class="dot bottom right" aria-hidden="true"></span>
    <span class="dot bottom left" aria-hidden="true"></span>
    <button class="btn" :type="type" :disabled="disabled">
      <slot />
    </button>
  </span>
</template>

<style scoped>
.dot-border-button {
  position: relative;
  display: inline-flex;
  justify-content: center;
  align-items: center;
  width: auto;
  height: auto;
  padding: var(--line-distance);
  user-select: none;
  isolation: isolate;
}
.dot-border-button::after {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image: repeating-linear-gradient(45deg, var(--grid-color) 0 1px, transparent 2px 5px);
  opacity: 0;
  z-index: -1;
}
.dot-border-button:has(.btn:hover)::after {
  animation: opacity-anim calc(var(--animation-speed) * 4) ease-in-out forwards;
}
.dot-border-button .btn {
  position: relative;
  display: flex;
  justify-content: center;
  align-items: center;
  padding: .55rem .8rem;
  border: 1px solid var(--grid-color);
  border-radius: 6px;
  background: transparent;
  color: var(--button-color);
  font: inherit;
  font-size: .85rem;
  font-weight: 600;
  cursor: pointer;
  transition: transform .2s ease-in-out, letter-spacing .2s ease-in-out, background-color .2s ease-in-out;
}
.dot-border-button--brand {
  --button-color: #fff;
  --grid-color: color-mix(in srgb, var(--vp-c-brand-1) 70%, transparent);
  --line-color: color-mix(in srgb, var(--vp-c-brand-1) 75%, transparent);
  --dot-color: var(--vp-c-brand-1);
}
.dot-border-button--brand .btn { background: var(--vp-c-brand-1); border-color: var(--vp-c-brand-1); }
.dot-border-button--neutral {
  --button-color: var(--vp-c-text-1);
  --grid-color: color-mix(in srgb, var(--vp-c-text-2) 70%, transparent);
  --line-color: color-mix(in srgb, var(--vp-c-text-2) 75%, transparent);
  --dot-color: var(--vp-c-text-2);
}
.dot-border-button--neutral .btn { background: var(--vp-c-bg-soft); }
.dot-border-button .btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--vp-c-brand-1) 88%, #000);
  color: #fff;
  transform: scale(1.03);
  letter-spacing: .02em;
}
.dot-border-button .btn:active:not(:disabled) { transform: scale(.98); }
.dot-border-button .btn:disabled { cursor: not-allowed; opacity: .55; }
.dot-border-button .btn:focus-visible { outline: 3px solid color-mix(in srgb, var(--vp-c-brand-1) 45%, transparent); outline-offset: 2px; }
.dot-border-button .dot {
  position: absolute;
  width: var(--dot-size);
  aspect-ratio: 1;
  border-radius: 2px;
  background: var(--dot-color);
  opacity: 0;
}
.dot-border-button:has(.btn:hover) .dot.top.left { top: 50%; left: 20%; animation: move-top-left var(--animation-speed) ease-in-out forwards; }
.dot-border-button:has(.btn:hover) .dot.top.right { top: 50%; right: 20%; animation: move-top-right var(--animation-speed) ease-in-out forwards; animation-delay: calc(var(--animation-speed) * .6); }
.dot-border-button:has(.btn:hover) .dot.bottom.right { bottom: 50%; right: 20%; animation: move-bottom-right var(--animation-speed) ease-in-out forwards; animation-delay: calc(var(--animation-speed) * 1.2); }
.dot-border-button:has(.btn:hover) .dot.bottom.left { bottom: 50%; left: 20%; animation: move-bottom-left var(--animation-speed) ease-in-out forwards; animation-delay: calc(var(--animation-speed) * 1.8); }
.dot-border-button .line { position: absolute; transition: all .3s ease-in-out; }
.dot-border-button .line.horizontal { height: var(--line-weight); width: 100%; background-image: repeating-linear-gradient(90deg, transparent 0 calc(var(--line-weight) * 2), var(--line-color) calc(var(--line-weight) * 2) calc(var(--line-weight) * 4)); }
.dot-border-button .line.vertical { width: var(--line-weight); height: 100%; background-image: repeating-linear-gradient(0deg, transparent 0 calc(var(--line-weight) * 2), var(--line-color) calc(var(--line-weight) * 2) calc(var(--line-weight) * 4)); }
.dot-border-button .line.top { top: calc(var(--line-weight) * -.5); transform-origin: top left; transform: rotate(5deg) scaleX(0); }
.dot-border-button:has(.btn:hover) .line.top { animation: draw-top var(--animation-speed) ease-in-out .8s forwards; }
.dot-border-button .line.right { right: calc(var(--line-weight) * -.5); transform-origin: top right; transform: rotate(5deg) scaleY(0); }
.dot-border-button:has(.btn:hover) .line.right { animation: draw-right var(--animation-speed) ease-in-out 1.4s forwards; }
.dot-border-button .line.bottom { bottom: calc(var(--line-weight) * -.5); transform-origin: bottom right; transform: rotate(5deg) scaleX(0); }
.dot-border-button:has(.btn:hover) .line.bottom { animation: draw-bottom var(--animation-speed) ease-in-out 2s forwards; }
.dot-border-button .line.left { left: calc(var(--line-weight) * -.5); transform-origin: bottom left; transform: scaleY(0); }
.dot-border-button:has(.btn:hover) .line.left { animation: draw-left var(--animation-speed) ease-in-out 2.4s forwards; }
@keyframes opacity-anim { 80% { opacity: 0; } 100% { opacity: 1; } }
@keyframes move-top-left { 90% { opacity: .6; } 100% { top: calc(var(--dot-size) * -.5); left: calc(var(--dot-size) * -.5); opacity: 1; } }
@keyframes move-top-right { 80% { opacity: .6; } 100% { top: calc(var(--dot-size) * -.5); right: calc(var(--dot-size) * -.5); opacity: 1; } }
@keyframes move-bottom-right { 80% { opacity: .6; } 100% { bottom: calc(var(--dot-size) * -.5); right: calc(var(--dot-size) * -.5); opacity: 1; } }
@keyframes move-bottom-left { 80% { opacity: .6; } 100% { bottom: calc(var(--dot-size) * -.5); left: calc(var(--dot-size) * -.5); opacity: 1; } }
@keyframes draw-top { to { transform: rotate(0) scaleX(1); } }
@keyframes draw-right { to { transform: rotate(0) scaleY(1); } }
@keyframes draw-bottom { to { transform: rotate(0) scaleX(1); } }
@keyframes draw-left { to { transform: rotate(0) scaleY(1); } }
@media (prefers-reduced-motion: reduce) {
  .dot-border-button *, .dot-border-button::after { animation: none !important; transition: none !important; }
}
</style>
