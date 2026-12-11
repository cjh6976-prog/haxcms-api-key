import { css } from "lit";

// Match the HAX account login dialog rather than the settings admin shell.
export const authenticationStyles = css`
  :host {
    display: block;
    color-scheme: var(--hax-ui-color-scheme, inherit);
    font-size: var(--hax-ui-admin-font-size, var(--ddd-font-size-5xs));
    font-family: var(--hax-ui-admin-font-family, var(--ddd-font-navigation));
    color: var(--hax-ui-text, var(--ddd-theme-default-coalyGray));
  }
  *, *::before, *::after { box-sizing: border-box; }
  .overlay {
    position: fixed;
    inset: var(--ddd-spacing-0);
    z-index: 1000;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--ddd-spacing-4);
    background: color-mix(in srgb, var(--ddd-theme-default-potentialMidnight) 65%, transparent);
  }
  .authentication-prompt {
    width: min(420px, 100%);
    max-height: calc(100dvh - var(--ddd-spacing-8));
    overflow-y: auto;
    overflow-x: hidden;
    border-radius: var(--ddd-radius-md);
    background: var(--hax-ui-surface);
    box-shadow: var(--ddd-boxShadow-lg);
  }
  .titlebar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--hax-ui-gap-md, var(--ddd-spacing-2));
    min-height: var(--hax-ui-titlebar-height);
    padding: var(--ddd-spacing-0) var(--ddd-spacing-4);
    background: var(--hax-ui-titlebar);
    color: var(--hax-ui-on-titlebar, var(--ddd-theme-default-white));
  }
  .titlebar h1 {
    display: flex;
    align-items: center;
    gap: var(--hax-ui-gap-md, var(--ddd-spacing-2));
    margin: var(--ddd-spacing-0);
    font-size: var(--ddd-font-size-4xs);
    font-weight: var(--ddd-font-weight-bold);
    line-height: var(--ddd-lh-150);
  }
  simple-icon-lite {
    --simple-icon-color: currentColor;
    --simple-icon-width: var(--ddd-icon-xxs);
    --simple-icon-height: var(--ddd-icon-xxs);
    flex: none;
  }
  .titlebar simple-icon-lite {
    --simple-icon-width: var(--ddd-icon-sm);
    --simple-icon-height: var(--ddd-icon-xxs);
  }
  .prompt-content {
    padding: var(--ddd-spacing-6) var(--ddd-spacing-6) var(--ddd-spacing-5);
  }

  .welcome, .field, .continue-button, .error-message {
    width: min(320px, 100%);
    margin-inline: auto;
  }
  rpg-character {
    display: block;
    width: fit-content;
    margin: var(--ddd-spacing-0) auto var(--hax-ui-gap-md, var(--ddd-spacing-2));
  }
  .password-step rpg-character { margin-block-end: var(--ddd-spacing-10); }
  .welcome {
    margin-block: var(--ddd-spacing-0) var(--hax-ui-gap-lg, var(--ddd-spacing-3));
    text-align: center;
    color: var(--hax-ui-text-muted, var(--ddd-theme-default-slateGray));
    font-weight: var(--ddd-font-weight-medium, 500);
    font-size: var(--hax-ui-admin-font-size, var(--ddd-font-size-5xs));
    line-height: var(--ddd-lh-150);
  }
  .notice { margin-block: var(--hax-ui-gap-lg, var(--ddd-spacing-3)) var(--ddd-spacing-0); }
  .notice:empty { margin: var(--ddd-spacing-0); }
  button { font: inherit; cursor: pointer; }
  button:focus-visible {
    outline: var(--hax-ui-focus-width, var(--ddd-border-size-sm)) solid var(--hax-ui-focus, var(--ddd-theme-default-link));
    outline-offset: 2px;
  }
  .password-input {
    position: relative;
  }

  simple-fields-field {
    --simple-fields-background-color: transparent;
    --simple-fields-border-bottom-size: 0;
    --simple-fields-border-bottom-focus-size: 0;
    --simple-fields-input-max-width: 100%;
    --simple-fields-row-hover-background-color: transparent;
    --simple-fields-row-focus-outline-width: 0;
    --simple-fields-placeholder-font-style: normal;
    --simple-fields-placeholder-color: var(--hax-ui-text-muted, var(--ddd-theme-default-slateGray));
    --simple-fields-placeholder-opacity: 1;
    --simple-fields-placeholder-focus-opacity: 1;
    --simple-fields-placeholder-focus-color: var(--hax-ui-text-muted, var(--ddd-theme-default-slateGray));
  }

  simple-fields-field::part(label),
  simple-fields-field::part(field-bottom),
  simple-fields-field::part(field-meta) { display: none; }

  simple-fields-field::part(field-main-inner) {
    display: block;
    inline-size: 100%;
  }

  simple-fields-field::part(option-inner) {
    display: block;
    margin: var(--ddd-spacing-0);
  }
  simple-fields-field::part(option-input) {
    display: block;
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    height: var(--hax-ui-field-height);
    padding: var(--ddd-spacing-0) var(--hax-ui-gap-lg, var(--ddd-spacing-3));
    border: var(--ddd-border-size-xs) solid var(--hax-ui-line-strong, var(--ddd-theme-default-limestoneGray));
    border-radius: var(--hax-ui-radius, var(--ddd-radius-xs));
    background: var(--hax-ui-surface);
    color: var(--hax-ui-text, var(--ddd-theme-default-coalyGray));
    font-family: var(--ddd-font-primary);
    font-size: var(--hax-ui-admin-font-size, var(--ddd-font-size-5xs));
    transition: border-color var(--hax-ui-duration) var(--hax-ui-easing);
  }
  .password-input simple-fields-field::part(option-input) { padding-inline-end: var(--ddd-spacing-10); }

  simple-fields-field::part(option-input):hover {
    border-color: var(--hax-ui-text-muted, var(--ddd-theme-default-slateGray));
  }

  simple-fields-field::part(option-input):disabled {
    color: var(--hax-ui-text-muted, var(--ddd-theme-default-slateGray));
    background: var(--hax-ui-hover);
  }

  simple-fields-field::part(option-input):focus {
    outline: var(--hax-ui-focus-width, var(--ddd-border-size-sm)) solid var(--hax-ui-focus, var(--ddd-theme-default-link));
    outline-offset: 2px;
  }
  .show-password {
    position: absolute;
    inset-inline-end: var(--hax-ui-gap, var(--ddd-spacing-1));
    inset-block: var(--ddd-spacing-0);
    margin-block: auto;
    display: grid;
    place-items: center;
    width: var(--ddd-spacing-8);
    height: var(--ddd-spacing-8);
    border: none;
    border-radius: var(--hax-ui-radius, var(--ddd-radius-xs));
    background: transparent;
    color: var(--hax-ui-text-muted, var(--ddd-theme-default-slateGray));
  }

  .show-password:hover {
    color: var(--hax-ui-text, var(--ddd-theme-default-coalyGray));
  }

  .show-password simple-icon-lite, .continue-button simple-icon-lite {
    --simple-icon-width: var(--hax-ui-icon);
    --simple-icon-height: var(--hax-ui-icon);
  }
  .continue-button {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--hax-ui-gap, var(--ddd-spacing-1));
    width: min(320px, 100%);
    height: var(--hax-ui-field-height);
    margin-top: var(--hax-ui-gap-md, var(--ddd-spacing-2));
    padding: var(--ddd-spacing-0) var(--hax-ui-gap-lg, var(--ddd-spacing-3));
    border: var(--ddd-border-size-xs) solid var(--hax-ui-line-strong, var(--ddd-theme-default-limestoneGray));
    border-radius: var(--hax-ui-radius, var(--ddd-radius-xs));
    background: var(--hax-ui-surface);
    color: var(--hax-ui-text, var(--ddd-theme-default-coalyGray));
    font-size: var(--hax-ui-button-font-size, var(--ddd-font-size-5xs));
    font-weight: var(--ddd-font-weight-medium, 500);
  }

  .continue-button:disabled {
    color: var(--hax-ui-text-muted, var(--ddd-theme-default-slateGray));
  }

  .continue-button:not(:disabled) {
    background: var(--hax-ui-primary, var(--ddd-theme-default-nittanyNavy));
    color: var(--hax-ui-on-primary, var(--ddd-theme-default-white));
    border-color: var(--hax-ui-primary, var(--ddd-theme-default-nittanyNavy));
    font-weight: var(--ddd-font-weight-bold, 700);
  }

  .continue-button:not(:disabled):hover {
    background: var(--hax-ui-primary-hover, var(--ddd-theme-default-beaverBlue));
    border-color: var(--hax-ui-primary-hover, var(--ddd-theme-default-beaverBlue));
  }

  button:disabled, simple-fields-field::part(option-input):disabled { cursor: not-allowed; }
  .error-message {
    margin-block: var(--hax-ui-gap-lg, var(--ddd-spacing-3));
    text-align: center;
    font-size: var(--hax-ui-admin-font-size, var(--ddd-font-size-5xs));
    color: var(--hax-ui-danger, var(--ddd-theme-default-original87Pink));
    font-family: var(--ddd-font-primary);
    line-height: var(--ddd-lh-150);
  }
  .account-actions, .passkeys {
    width: min(320px, 100%);
    margin-inline: auto;
  }

  .account-actions {
    display: grid;
    justify-items: stretch;
    gap: var(--hax-ui-gap-md, var(--ddd-spacing-2));
  }

  .account-actions .continue-button { margin: var(--ddd-spacing-0); }

  .log-out-row {
    border-block-start: var(--ddd-border-size-xs) solid var(--hax-ui-line);
    padding-block-start: var(--ddd-spacing-2);
  }

  .hax-ui-btn.ghost.log-out {
    width: 100%;
    min-height: var(--hax-ui-field-height);
    gap: var(--ddd-spacing-2);
    padding-inline: var(--ddd-spacing-3);
  }

  .hax-ui-btn.ghost.log-out:not(:disabled) {
    color: var(--hax-ui-danger, var(--ddd-theme-default-original87Pink));
    font-weight: var(--ddd-font-weight-bold);
  }

  .hax-ui-btn.ghost.log-out:hover:not(:disabled) { background-color: var(--hax-ui-danger-soft); }

  .log-out simple-icon-lite {
    --simple-icon-width: var(--ddd-icon-xxs);
    --simple-icon-height: var(--ddd-icon-xxs);
  }

  .text-button {
    justify-self: center;
    border: none;
    border-radius: var(--hax-ui-radius, var(--ddd-radius-xs));
    padding: var(--ddd-spacing-2);
    background: transparent;
    color: var(--hax-ui-accent, var(--ddd-theme-default-beaverBlue));
    text-decoration: underline;
  }

  .switch-account { padding: var(--ddd-spacing-0); }
  .hax-ui-btn.signup-button, .hax-ui-btn.passkey-login {
    display: flex;
    width: min(320px, 100%);
    min-height: var(--hax-ui-field-height);
    margin: var(--ddd-spacing-2) auto var(--ddd-spacing-0);
  }

  .text-button.signup-link {
    display: block;
    margin: var(--ddd-spacing-2) auto var(--ddd-spacing-0);
  }

  .passkeys { margin-block: var(--hax-ui-gap-lg, var(--ddd-spacing-3)) var(--ddd-spacing-0); }
  .passkeys summary {
    display: inline-flex;
    gap: var(--ddd-spacing-2);
    padding: var(--ddd-spacing-1) var(--ddd-spacing-0);
    background: transparent;
    font-size: var(--ddd-font-size-5xs);
    font-weight: var(--ddd-font-weight-medium);
    color: var(--hax-ui-accent, var(--ddd-theme-default-beaverBlue));
    filter: none;
    transition: none;
  }
  .passkeys details > summary:is(:hover, :focus),
  .passkeys details[open] > summary {
    background: transparent;
  }
  .passkeys summary::after {
    margin: var(--ddd-spacing-0);
    font-size: inherit;
  }
  .passkeys summary:focus-visible {
    outline: var(--hax-ui-focus-width, var(--ddd-border-size-sm)) solid var(--hax-ui-focus, var(--ddd-theme-default-link));
    outline-offset: -2px;
  }
  .passkeys {
    padding: var(--ddd-spacing-0);
    list-style: none;
    font-size: var(--ddd-font-size-5xs);
  }
  .passkeys li {
    padding: var(--ddd-spacing-3);
    border: var(--ddd-border-size-xs) solid var(--hax-ui-line, var(--ddd-theme-default-limestoneLight));
    border-radius: var(--hax-ui-radius, var(--ddd-radius-xs));
    background: var(--hax-ui-content-group);
  }
  .passkeys li + li { margin-block-start: var(--hax-ui-gap-md, var(--ddd-spacing-2)); }
  .passkey-row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--ddd-spacing-2);
  }
  .passkey-row strong { overflow-wrap: anywhere; }
  .passkey-actions {
    display: flex;
    align-items: center;
    gap: var(--ddd-spacing-2);
  }
  .passkey-row .hax-ui-icon-btn simple-icon-lite,
  .delete-passkey-dialog simple-icon-lite {
    --simple-icon-width: var(--hax-ui-icon);
    --simple-icon-height: var(--hax-ui-icon);
  }
  .passkey-dialog {
    width: min(360px, calc(100% - var(--ddd-spacing-8)));
    padding: var(--ddd-spacing-5);
    border: var(--ddd-border-size-xs) solid var(--hax-ui-line, var(--ddd-theme-default-limestoneLight));
    border-radius: var(--ddd-radius-md);
    background: var(--hax-ui-surface);
    color: var(--hax-ui-text, var(--ddd-theme-default-coalyGray));
  }
  .passkey-dialog::backdrop {
    background: color-mix(in srgb, var(--ddd-theme-default-potentialMidnight) 65%, transparent);
  }
  .passkey-dialog h2 {
    margin: var(--ddd-spacing-0);
    font-size: var(--ddd-font-size-4xs);
  }
  .passkey-dialog .field { margin-block: var(--ddd-spacing-3); }
  .passkey-dialog-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--ddd-spacing-2);
  }
  .passkeys time {
    display: block;
    color: var(--hax-ui-text-muted, var(--ddd-theme-default-slateGray));
  }
  .passkeys details { margin-block-start: var(--hax-ui-gap, var(--ddd-spacing-1)); }
  code {
    margin: var(--ddd-spacing-0);
    padding: var(--ddd-spacing-0);
    border: none;
    background: transparent;
    color: inherit;
    font-size: var(--ddd-font-size-6xs);
    letter-spacing: var(--ddd-ls-16-sm);
    overflow-wrap: anywhere;
  }

  @media (max-width: 600px) {
    .prompt-content { padding: var(--ddd-spacing-4); }
    .titlebar { padding-inline: var(--ddd-spacing-4); }
  }
  @media (prefers-reduced-motion: reduce) {
    simple-fields-field::part(option-input) {
      transition: none;
    }
  }

  @media (max-height: 500px) {
    .prompt-content { padding-block: var(--ddd-spacing-4); }
    rpg-character { margin-bottom: var(--ddd-spacing-4); }
  }
`;

