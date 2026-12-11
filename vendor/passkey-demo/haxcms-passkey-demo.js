/**
 * Copyright 2026 Brandon Park
 * @license Apache-2.0, see LICENSE for full text.
 */
// Adapted for embedding in the API settings confirmation dialog; original behavior retained.
import { LitElement, html, css } from "lit";
import { DDDSuper } from "@haxtheweb/d-d-d/d-d-d.js";
import { HaxUiAdminControls } from "@haxtheweb/d-d-d/lib/HaxUiAdminControls.js";
import { HaxUiAdminTokens } from "@haxtheweb/d-d-d/lib/HaxUiAdminTokens.js";
import { I18NMixin } from "@haxtheweb/i18n-manager/lib/I18NMixin.js";
import "@haxtheweb/rpg-character/rpg-character.js";
import { loadAvatarCode } from "@haxtheweb/rpg-character/lib/rpg-character-avatar.js";
import "@haxtheweb/simple-fields/lib/simple-fields-field.js";
import "@haxtheweb/simple-icon/lib/simple-icon-lite.js";
import { browserSupportsWebAuthn, startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { authenticationStyles } from "./lib/authentication-styles.js";
import { haxUiStyles } from "./lib/hax-ui-styles.js";

const icons = {
  key: new URL("./icons/key.svg", import.meta.url).href,
  login: new URL("./icons/login.svg", import.meta.url).href,
  account: new URL("./icons/account-circle.svg", import.meta.url).href,
  edit: new URL("./icons/edit.svg", import.meta.url).href,
  delete: new URL("./icons/delete.svg", import.meta.url).href,
  visibility: new URL("./icons/visibility.svg", import.meta.url).href,
  visibilityOff: new URL("./icons/visibility-off.svg", import.meta.url).href,
};
const localesPath = new URL("./locales/", import.meta.url).href.slice(0, -1);

/**
 * Password sign-in, passkey enrollment, and passkey sign-in for the HAXCMS demo.
 * @demo index.html
 * @element haxcms-passkey-demo
 */
export class HaxcmsPasskeyDemo extends DDDSuper(I18NMixin(LitElement)) {
  static get tag() {
    return "haxcms-passkey-demo";
  }

  static get properties() {
    return {
      ...super.properties,
      title: { type: String },
      _account: { state: true },
      _ready: { state: true },
      _busy: { state: true },
      _supported: { state: true },
      _passkeyAction: { state: true },
      _passwordStep: { state: true },
      _signup: { state: true },
      _offerPasskey: { state: true },
      _showPassword: { state: true },
      _username: { state: true },
      _password: { state: true },
      _notice: { state: true },
      _error: { state: true },
      _renameError: { state: true },
    };
  }

  static get styles() {
    return [super.styles, ...HaxUiAdminTokens, ...HaxUiAdminControls, haxUiStyles, authenticationStyles, css`
      :host { color-scheme: light; }
      .overlay { position: static; padding: 0; background: transparent; display: block; }
      .authentication-prompt { width: 100%; max-height: none; box-shadow: none; }
      rpg-character { display: none; }
      .prompt-content { padding: 16px; }
    `];
  }

  constructor() {
    super();
    this.title = "";
    this._account = null;
    this._busy = true;
    this._notice = "";
    this._error = "";
    this._username = "";
    this._password = "";
    this._showPassword = false;
    this._passwordStep = false;
    this._signup = false;
    this._offerPasskey = false;
    this.t = {
      ...this.t,
      loginTitle: "Login to HAX",
      enterUsername: "Enter User name",
      next: "Next",
      welcomeBack: "Welcome back, {username}!",
      notYou: "Not you?",
      username: "Username",
      password: "Password",
      usernamePlaceholder: "Enter your username",
      passwordPlaceholder: "Enter your password",
      signupPasswordPlaceholder: "Use 2 to 128 characters",
      showPassword: "Show password",
      hidePassword: "Hide password",
      login: "Login",
      signingIn: "Signing in…",
      createAccount: "Create account",
      creatingAccount: "Creating account…",
      backToLogin: "Back to login",
      signupHint: "Choose a username and password.",
      passkeyLogin: "Sign in with a passkey",
      passkeyLoginSuccess: "You signed in with your passkey.",
      accountTitle: "Account security",
      signedIn: "Signed in as",
      addPasskey: "Add a passkey",
      addPasskeyTitle: "Add a passkey?",
      addPasskeyDescription: "Use a passkey to sign in next time.",
      notNow: "Not now",
      empty: "No passkeys enrolled.",
      passkey: "Passkey",
      credentialId: "Credential ID",
      signOut: "Log out",
      confirmPassword: "Confirm your password",
      verifyPasskey: "Verify with a passkey",
      verifyEnrolledPasskey: "Use an enrolled passkey to continue.",
      verifyRemoval: "Confirm your password or use an enrolled passkey.",
      setRecoveryEmail: "Set up recovery email",
      recoveryEmail: "Recovery email",
      recoveryEmailVerified: "Recovery email verified.",
      recoverPasskey: "Can’t use your passkey?",
      sendRecoveryCode: "Send code",
      recoveryCode: "Email code",
      enterRecoveryCode: "Enter the six-digit code we sent to your email.",
      verifyRecoveryCode: "Verify email",
      enrollReplacement: "Add a replacement passkey",
      passkeyPrompt: "Follow the prompt from your browser or device.",
      passkeyAdded: "Passkey added to this account.",
      renamePasskey: "Rename passkey",
      passkeyName: "Passkey name",
      passkeyNameRequired: "Enter a passkey name.",
      passkeyRenamed: "Passkey renamed.",
      save: "Save",
      deletePasskey: "Delete passkey",
      deletePasskeyConfirm: "This passkey will no longer sign in to this account.",
      passkeyDeleted: "Passkey deleted from this account.",
      cancel: "Cancel",
      passkeyCancelled: "The passkey prompt was canceled or timed out. You can try again.",
      passkeysUnsupported: "Passkeys are unavailable in this browser.",
      sessionExpired: "Your session ended. Sign in again.",
      serverUnavailable: "Start the local demo with npm start to sign in and enroll a passkey.",
      requestFailed: "Unable to complete the request. Try again.",
    };
    this.registerLocalization({
      context: this,
      localesPath,
    });
  }

  async firstUpdated() {
    try {
      const { account } = await this._request("/session");
      this._supported = browserSupportsWebAuthn();
      this._account = account;
      this._ready = true;
    } catch (error) {
      this._notice = error.status === 503 ? error.message : this.t.serverUnavailable;
    } finally {
      this._busy = false;
    }
    if (this._ready && !this._account) {
      await this.updateComplete;
      this.renderRoot.querySelector("#username").focus();
    }
  }

  render() {
    const account = this._account;
    const avatarName = account ? account.username : this._username;
    return html`
      <div class="overlay">
        <main class="authentication-prompt" aria-labelledby="authentication-title">
          <header class="titlebar">
            <h1 id="authentication-title" tabindex="-1">
              <simple-icon-lite src=${icons.key} aria-hidden="true"></simple-icon-lite>
              ${account ? (this._offerPasskey ? this.t.addPasskeyTitle : this.t.accountTitle)
                : this._signup ? this.t.createAccount : this.title || this.t.loginTitle}
            </h1>
          </header>
          <div class=${!account && this._passwordStep ? "prompt-content password-step" : "prompt-content"}>
            <rpg-character seed=${avatarName} code=${loadAvatarCode(avatarName)}
              height="110" width="88" aria-hidden="true"></rpg-character>
            <p class="welcome">${this._renderWelcome(account)}</p>
            ${this._error ? html`<p class="error-message" role="alert">${this._error}</p>` : ""}
            ${account ? (this._offerPasskey ? this._renderEnrollmentOffer() : this._renderAccount(account)) : this._renderLogin()}
            ${account ? this._renderPasskeyVerification(account) : ""}
            ${account && Object.hasOwn(account, "recoveryEmailVerified") ? this._renderRecoveryCode() : ""}
            <p class="welcome notice" role="status">${this._notice}</p>
          </div>
        </main>
      </div>
    `;
  }

  _renderWelcome(account) {
    if (account) return html`${this.t.signedIn} <strong>${account.username}</strong>.`;
    if (this._signup) return this.t.signupHint;
    if (!this._passwordStep) return this.t.enterUsername;
    return html`
      ${this.t.welcomeBack.replace("{username}", () => this._username)}
      <button class="text-button switch-account" type="button" ?disabled=${this._busy} @click=${this._changeUsername}>
        ${this.t.notYou}
      </button>
    `;
  }

  _renderLogin() {
    const disabled = this._busy || !this._ready;
    const passwordStep = this._passwordStep;
    const signup = this._signup;
    return html`
      <form @submit=${passwordStep || signup ? this._signIn : this._continueToPassword} @keydown=${this._submitOnEnter}>
        ${!passwordStep ? html`<div class="field">
          <simple-fields-field id="username" label=${this.t.username}
            placeholder=${this.t.usernamePlaceholder} autocomplete="username"
            .value=${this._username} ?disabled=${disabled}
            @value-changed=${this._updateUsername}></simple-fields-field>
        </div>` : ""}
        ${passwordStep || signup ? html`
          <div class="field password-input">
            <simple-fields-field id="password" label=${this.t.password}
              placeholder=${signup ? this.t.signupPasswordPlaceholder : this.t.passwordPlaceholder}
              autocomplete=${signup ? "new-password" : "current-password"}
              type=${this._showPassword ? "text" : "password"}
              .value=${this._password} ?disabled=${disabled}
              @value-changed=${this._updatePassword}></simple-fields-field>
            <button type="button" class="show-password" ?disabled=${disabled}
              aria-label=${this._showPassword ? this.t.hidePassword : this.t.showPassword}
              aria-pressed=${this._showPassword ? "true" : "false"} @click=${this._togglePassword}>
              <simple-icon-lite src=${this._showPassword ? icons.visibility : icons.visibilityOff}
                aria-hidden="true"></simple-icon-lite>
            </button>
          </div>
        ` : ""}
        <button class=${signup ? "hax-ui-btn ghost signup-button" : "continue-button"} type="submit"
          ?disabled=${disabled || (!passwordStep && !this._username.trim()) || ((passwordStep || signup) && !this._password)}>
          ${signup ? (this._busy ? this.t.creatingAccount : this.t.createAccount) : passwordStep ? html`
            <simple-icon-lite src=${icons.login} aria-hidden="true"></simple-icon-lite>
            ${this._busy ? this.t.signingIn : this.t.login}
          ` : html`<span aria-hidden="true">→</span> ${this.t.next}`}
        </button>
      </form>
      ${!passwordStep ? html`
        <button class=${signup ? "text-button signup-link" : "hax-ui-btn ghost signup-button signup-link"}
          type="button" ?disabled=${disabled} @click=${this._toggleSignup}>
          ${signup ? this.t.backToLogin : this.t.createAccount}
        </button>
      ` : ""}
      ${passwordStep && this._supported ? html`
        <button class="hax-ui-btn ghost passkey-login" type="button" ?disabled=${disabled} @click=${this._signInWithPasskey}>
          ${this.t.passkeyLogin}
        </button>
      ` : ""}
    `;
  }

  _renderAddPasskeyButton() {
    return html`
      <button class="continue-button add-passkey" type="button" ?disabled=${this._busy || !this._supported}
        @click=${this._openPasskeyAddition}>
        <simple-icon-lite src=${icons.key} aria-hidden="true"></simple-icon-lite>
        ${this.t.addPasskey}
      </button>
    `;
  }

  _renderEnrollmentOffer() {
    return html`
      <p class="welcome">${this.t.addPasskeyDescription}</p>
      <div class="account-actions">
        ${this._renderAddPasskeyButton()}
        <button class="text-button" type="button" ?disabled=${this._busy} @click=${this._dismissEnrollment}>
          ${this.t.notNow}
        </button>
      </div>
    `;
  }

  _renderAccount(account) {
    return html`
      ${account.passkeys.length ? html`
        <ul class="passkeys" aria-label=${this.t.accountTitle}>
          ${account.passkeys.map(passkey => html`
            <li>
              <div class="passkey-row">
                <div>
                  <strong>${passkey.name || this.t.passkey}</strong>
                  <time datetime=${passkey.createdAt}>${new Date(passkey.createdAt).toLocaleDateString()}</time>
                </div>
                <div class="passkey-actions">
                  <button class="hax-ui-icon-btn rename-passkey" type="button" ?disabled=${this._busy}
                    aria-label=${this.t.renamePasskey} title=${this.t.renamePasskey}
                    @click=${event => this._openPasskeyRename(event, passkey)}>
                    <simple-icon-lite src=${icons.edit} aria-hidden="true"></simple-icon-lite>
                  </button>
                  <button class="hax-ui-icon-btn danger" type="button" ?disabled=${this._busy}
                    aria-label=${this.t.deletePasskey} title=${this.t.deletePasskey}
                    data-credential-id=${passkey.credentialId} @click=${this._confirmPasskeyDeletion}>
                    <simple-icon-lite src=${icons.delete} aria-hidden="true"></simple-icon-lite>
                  </button>
                </div>
              </div>
              <details>
                <summary>${this.t.credentialId}</summary>
                <code>${passkey.credentialId}</code>
              </details>
            </li>
          `)}
        </ul>
      ` : html`<p class="welcome">${this.t.empty}</p>`}
      <div class="account-actions">
        ${this._renderAddPasskeyButton()}
        ${!this._supported ? html`<p class="welcome">${this.t.passkeysUnsupported}</p>` : ""}
        ${Object.hasOwn(account, "recoveryEmailVerified") && !account.recoveryEmailVerified ? html`
          <button class="hax-ui-btn ghost" type="button" ?disabled=${this._busy || (!this._supported && account.passkeys.length > 0)}
            @click=${this._openRecoveryEmail}>${this.t.setRecoveryEmail}</button>
        ` : ""}
        ${account.recoveryEmailVerified && account.passkeys.length && this._supported ? html`
          <button class="hax-ui-btn ghost" type="button" ?disabled=${this._busy}
            @click=${this._openPasskeyRecovery}>${this.t.recoverPasskey}</button>
        ` : ""}
        <div class="log-out-row">
          <button class="hax-ui-btn ghost log-out" type="button" ?disabled=${this._busy}
            @click=${this._signOut}>
            <simple-icon-lite src=${icons.account} aria-hidden="true"></simple-icon-lite>
            ${this.t.signOut}
          </button>
        </div>
      </div>
      <dialog class="passkey-dialog rename-passkey-dialog" aria-labelledby="rename-passkey-title">
        <h2 id="rename-passkey-title">${this.t.renamePasskey}</h2>
        <form @submit=${this._savePasskeyName} @keydown=${this._submitOnEnter}>
          <div class="field">
            <simple-fields-field id="passkey-name" label=${this.t.passkeyName}
              .maxlength=${80} autocomplete="off"></simple-fields-field>
          </div>
          ${this._renameError ? html`<p class="error-message" role="alert">${this._renameError}</p>` : ""}
          <div class="passkey-dialog-actions">
            <button class="hax-ui-btn" type="button" @click=${this._cancelPasskeyRename}>${this.t.cancel}</button>
            <button class="hax-ui-btn" type="submit">${this.t.save}</button>
          </div>
        </form>
      </dialog>
    `;
  }

  _renderPasskeyVerification(account) {
    const remove = this._passkeyAction === "remove";
    const setup = this._passkeyAction === "recovery-email";
    const recover = this._passkeyAction === "recover-passkey";
    const count = account.passkeys.length;
    const password = recover || remove || !count;
    const passkey = !recover && this._supported && (remove ? count > 1 : count > 0);
    const title = setup ? this.t.setRecoveryEmail : recover ? this.t.enrollReplacement :
      remove ? this.t.deletePasskey : this.t.addPasskey;
    return html`
      <dialog class="passkey-dialog verification-dialog ${remove ? "delete-passkey-dialog" : ""}"
        aria-labelledby="verification-title" aria-describedby="verification-detail"
        @close=${this._clearConfirmationPassword}>
        <h2 id="verification-title">${title}</h2>
        <p id="verification-detail">
          ${remove ? this.t.deletePasskeyConfirm : ""}
          ${password && passkey ? this.t.verifyRemoval :
            password ? this.t.confirmPassword + "." : this.t.verifyEnrolledPasskey}
        </p>
        <form @submit=${this._confirmWithPassword} @keydown=${this._submitOnEnter}>
          ${setup ? html`<div class="field">
            <simple-fields-field id="recovery-email" type="email" autocomplete="email"
              label=${this.t.recoveryEmail} placeholder=${this.t.recoveryEmail}></simple-fields-field>
          </div>` : ""}
          ${password ? html`<div class="field">
            <simple-fields-field id="confirmation-password" type="password"
              label=${this.t.confirmPassword} autocomplete="current-password"></simple-fields-field>
          </div>` : ""}
          <div class="passkey-dialog-actions">
            <button class="hax-ui-btn cancel-verification" type="button" autofocus
              @click=${this._cancelVerification}>${this.t.cancel}</button>
            ${password ? html`<button class=${remove ? "hax-ui-btn danger" : "hax-ui-btn"} type="submit">
              ${remove ? html`<simple-icon-lite src=${icons.delete} aria-hidden="true"></simple-icon-lite>${this.t.deletePasskey}`
                : setup || recover ? this.t.sendRecoveryCode : this.t.addPasskey}
            </button>` : ""}
            ${passkey ? html`<button class="hax-ui-btn primary verify-passkey" type="button"
              @click=${this._confirmWithPasskey}>${this.t.verifyPasskey}</button>` : ""}
          </div>
        </form>
      </dialog>
    `;
  }

  _renderRecoveryCode() {
    const setup = this._passkeyAction === "recovery-email";
    const title = setup ? this.t.verifyRecoveryCode : this.t.enrollReplacement;
    return html`
      <dialog class="passkey-dialog recovery-code-dialog" aria-labelledby="recovery-code-title">
        <h2 id="recovery-code-title">${title}</h2>
        <p>${this.t.enterRecoveryCode}</p>
        <form @submit=${this._completeRecovery} @keydown=${this._submitOnEnter}>
          <div class="field">
            <simple-fields-field id="recovery-code" autocomplete="one-time-code" .maxlength=${6}
              label=${this.t.recoveryCode} placeholder=${this.t.recoveryCode}></simple-fields-field>
          </div>
          <div class="passkey-dialog-actions">
            <button class="hax-ui-btn" type="button" @click=${this._cancelVerification}>${this.t.cancel}</button>
            <button class="hax-ui-btn primary" type="submit">${title}</button>
          </div>
        </form>
      </dialog>
    `;
  }

  _updateUsername(event) {
    this._username = event.currentTarget.value || "";
  }

  async _continueToPassword(event) {
    event.preventDefault();
    const username = this._username.trim();
    if (this._busy || !this._ready || !username) return;
    this._username = username;
    this._notice = "";
    this._error = "";
    this._passwordStep = true;
    await this.updateComplete;
    this.renderRoot.querySelector(this._account ? "h1" : "#password").focus();
  }

  _resetLogin() {
    this._username = "";
    this._password = "";
    this._showPassword = false;
    this._passwordStep = false;
    this._signup = false;
    this._offerPasskey = false;
  }

  _handleExpiredSession() {
    this._account = null;
    this._resetLogin();
    this._error = this.t.sessionExpired;
  }

  async _changeUsername() {
    this._resetLogin();
    this._error = "";
    this._notice = "";
    await this.updateComplete;
    this.renderRoot.querySelector("#username").focus();
  }

  async _toggleSignup() {
    this._signup = !this._signup;
    this._password = "";
    this._showPassword = false;
    this._error = "";
    this._notice = "";
    await this.updateComplete;
    this.renderRoot.querySelector("#username").focus();
  }

  async _dismissEnrollment() {
    this._offerPasskey = false;
    this._error = "";
    this._notice = "";
    await this.updateComplete;
    this.renderRoot.querySelector("h1").focus();
  }

  _updatePassword(event) {
    this._password = event.currentTarget.value || "";
  }

  _togglePassword() {
    this._showPassword = !this._showPassword;
  }

  _submitOnEnter(event) {
    if (event.key === "Enter" && event.target.localName === "simple-fields-field") {
      event.preventDefault();
      event.currentTarget.requestSubmit();
    }
  }

  async _request(path, method = "GET", body) {
    const api = "/demo-api";
    const response = await globalThis.fetch(`${api}${path}`, {
      method,
      cache: "no-store",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const type = response.headers.get("content-type") || "";
    if (!type.includes("application/json")) throw new Error(this.t.requestFailed);
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.message || this.t.requestFailed), {
      status: response.status,
    });
    return data;
  }

  async _signIn(event) {
    event.preventDefault();
    if (this._busy || !this._ready || !this._username || !this._password) return;
    this._busy = true;
    this._error = "";
    this._notice = "";
    try {
      const { account } = await this._request(this._signup ? "/signup" : "/session", "POST", {
        username: this._username.trim(),
        password: this._password,
      });
      this._account = account;
      this._signup = false;
      this._offerPasskey = this._supported && !account.passkeys.length;
      this._showPassword = false;
    } catch (error) {
      this._error = error.message;
    } finally {
      this._password = "";
      this._busy = false;
    }
    await this.updateComplete;
    this.renderRoot.querySelector(this._account ? "h1" : "#password").focus();
  }

  async _signInWithPasskey() {
    if (this._busy || !this._ready || !this._supported || !this._passwordStep) return;
    this._busy = true;
    this._error = "";
    this._notice = "";
    try {
      const optionsJSON = await this._request("/passkey-sign-in/options", "POST", { username: this._username });
      this._notice = this.t.passkeyPrompt;
      const response = await startAuthentication({ optionsJSON });
      const { account } = await this._request("/passkey-sign-in", "POST", response);
      this._account = account;
      this._password = "";
      this._showPassword = false;
      this._notice = this.t.passkeyLoginSuccess;
    } catch (error) {
      this._notice = "";
      this._error = this._passkeyError(error);
    } finally {
      this._busy = false;
    }
    await this.updateComplete;
    this.renderRoot.querySelector(this._account ? "h1" : ".passkey-login").focus();
  }

  _passkeyError(error) {
    const cancelled = error.name === "NotAllowedError" ||
      (error.cause && error.cause.name === "NotAllowedError");
    return cancelled ? this.t.passkeyCancelled : error.message;
  }

  _openPasskeyAddition(event) {
    return this._openPasskeyVerification("add", event.currentTarget);
  }

  _confirmPasskeyDeletion(event) {
    return this._openPasskeyVerification("remove", event.currentTarget);
  }

  _openRecoveryEmail(event) {
    return this._openPasskeyVerification("recovery-email", event.currentTarget);
  }

  _openPasskeyRecovery(event) {
    return this._openPasskeyVerification("recover-passkey", event.currentTarget);
  }

  async _openPasskeyVerification(action, button) {
    if (this._busy || !this._account) return;
    this._passkeyAction = action;
    this._passkeyActionButton = button;
    await this.updateComplete;
    this.renderRoot.querySelector(".verification-dialog").showModal();
  }

  _clearConfirmationPassword() {
    const field = this.renderRoot.querySelector("#confirmation-password");
    if (field) field.value = "";
  }

  _cancelVerification(event) {
    this._clearConfirmationPassword();
    event.currentTarget.closest("dialog").close();
  }

  _confirmWithPassword(event) {
    event.preventDefault();
    const field = this.renderRoot.querySelector("#confirmation-password");
    if (!field) return;
    if (!field.value) {
      field.focus();
      return;
    }
    return this._changePasskey({ password: field.value });
  }

  _confirmWithPasskey() {
    return this._changePasskey();
  }

  async _changePasskey(proof) {
    if (this._busy || !this._account) return;
    const action = this._passkeyAction;
    const button = this._passkeyActionButton;
    const credentialId = button.dataset.credentialId;
    const emailField = this.renderRoot.querySelector("#recovery-email");
    const email = emailField && (emailField.value || "").trim();
    if (emailField && !email) {
      emailField.focus();
      return;
    }
    this._clearConfirmationPassword();
    this.renderRoot.querySelector(".verification-dialog").close();
    this._busy = true;
    this._error = "";
    this._notice = "";
    let changed = false;
    try {
      if (!proof) {
        const optionsJSON = await this._request("/passkeys/verification/options", "POST", {
          action, credentialId, email: email || undefined,
        });
        this._notice = this.t.passkeyPrompt;
        proof = { assertion: await startAuthentication({ optionsJSON }) };
      }
      if (action === "recovery-email" || action === "recover-passkey") {
        const path = action === "recovery-email" ? "/recovery/email" : "/recovery/passkey";
        await this._request(path, "POST", { ...proof, email: email || undefined });
        const dialog = this.renderRoot.querySelector(".recovery-code-dialog");
        const field = dialog.querySelector("#recovery-code");
        field.value = "";
        this._notice = "";
        dialog.showModal();
        field.focus();
        return;
      }
      if (action === "add") {
        await this._registerPasskey("/passkeys/options", proof);
      } else {
        const { account } = await this._request("/passkeys", "DELETE", { credentialId, ...proof });
        this._account = account;
        this._notice = this.t.passkeyDeleted;
      }
      changed = true;
    } catch (error) {
      this._notice = "";
      if (error.status === 401) this._handleExpiredSession();
      else this._error = this._passkeyError(error);
    } finally {
      this._busy = false;
    }
    await this.updateComplete;
    const target = this._account ? (changed ? this.renderRoot.querySelector("h1") : button)
      : this.renderRoot.querySelector("#username");
    target.focus();
  }

  async _registerPasskey(path, proof) {
    const optionsJSON = await this._request(path, "POST", proof);
    this._notice = this.t.passkeyPrompt;
    const response = await startRegistration({ optionsJSON });
    const { account } = await this._request("/passkeys", "POST", response);
    this._account = account;
    this._offerPasskey = false;
    this._notice = this.t.passkeyAdded;
  }

  async _completeRecovery(event) {
    event.preventDefault();
    if (this._busy || !this._account) return;
    const field = this.renderRoot.querySelector("#recovery-code");
    const code = (field.value || "").trim();
    if (!/^\d{6}$/.test(code)) {
      field.focus();
      return;
    }
    const setup = this._passkeyAction === "recovery-email";
    field.value = "";
    this.renderRoot.querySelector(".recovery-code-dialog").close();
    this._busy = true;
    this._error = "";
    try {
      if (setup) {
        const { account } = await this._request("/recovery/email/verify", "POST", { code });
        this._account = account;
        this._notice = this.t.recoveryEmailVerified;
      } else {
        await this._registerPasskey("/recovery/passkey/options", { code });
      }
    } catch (error) {
      this._notice = "";
      if (error.status === 401) this._handleExpiredSession();
      else this._error = this._passkeyError(error);
    } finally {
      this._busy = false;
    }
    await this.updateComplete;
    const target = this._account ? (this._error ? this._passkeyActionButton : this.renderRoot.querySelector("h1"))
      : this.renderRoot.querySelector("#username");
    target.focus();
  }

  _openPasskeyRename(event, passkey) {
    this._renameError = "";
    this._renamePasskeyButton = event.currentTarget;
    this._renameCredentialId = passkey.credentialId;
    const field = this.renderRoot.querySelector("#passkey-name");
    field.value = passkey.name || "";
    this.renderRoot.querySelector(".rename-passkey-dialog").showModal();
    field.focus();
  }

  async _savePasskeyName(event) {
    event.preventDefault();
    if (this._busy || !this._account) return;
    const field = this.renderRoot.querySelector("#passkey-name");
    const name = (field.value || "").trim();
    if (!name) {
      this._renameError = this.t.passkeyNameRequired;
      field.focus();
      return;
    }

    const button = this._renamePasskeyButton;
    this.renderRoot.querySelector(".rename-passkey-dialog").close();
    this._busy = true;
    this._error = "";
    this._notice = "";
    try {
      const { account } = await this._request("/passkeys", "PATCH", { credentialId: this._renameCredentialId, name });
      this._account = account;
      this._notice = this.t.passkeyRenamed;
    } catch (error) {
      if (error.status === 401) this._handleExpiredSession();
      else this._error = error.message;
    } finally {
      this._busy = false;
    }
    await this.updateComplete;
    const target = this._account ? button : this.renderRoot.querySelector("#username");
    target.focus();
  }

  _cancelPasskeyRename(event) {
    event.currentTarget.closest("dialog").close();
  }

  async _signOut() {
    if (this._busy) return;
    this._busy = true;
    this._notice = "";
    this._error = "";
    try {
      await this._request("/session", "DELETE");
      this._account = null;
      this._resetLogin();
    } catch (error) {
      if (error.status === 401) this._handleExpiredSession();
      else this._error = error.message;
    } finally {
      this._busy = false;
    }
    await this.updateComplete;
    const selector = this._account ? ".log-out" : "#username";
    this.renderRoot.querySelector(selector).focus();
  }

  haxHooks() {
    return { gizmoRegistration: "haxgizmoRegistration" };
  }

  haxgizmoRegistration() {
    globalThis.dispatchEvent(new CustomEvent("i18n-manager-register-element", {
      detail: {
        namespace: "haxcms-passkey-demo.haxProperties",
        localesPath,
      },
    }));
  }

  static get haxProperties() {
    return new URL("./lib/haxcms-passkey-demo.haxProperties.json", import.meta.url).href;
  }
}

globalThis.customElements.define(HaxcmsPasskeyDemo.tag, HaxcmsPasskeyDemo);

