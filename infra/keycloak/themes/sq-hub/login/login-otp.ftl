<#import "template.ftl" as layout>
<#import "field.ftl" as field>
<#import "buttons.ftl" as buttons>
<@layout.registrationLayout displayMessage=!messagesPerField.existsError('totp'); section>
    <#if section="header">
        ${msg("akunSqOtpTitle")}
    <#elseif section="form">
        <#-- The code field renders its own error element so the input can point at it with aria-describedby. -->
        <#assign otpError=kcSanitize(messagesPerField.get('totp'))?no_esc>
        <form id="kc-otp-login-form" class="${properties.kcFormClass!}" onsubmit="login.disabled = true; return true;" action="${url.loginAction}" method="post">
            <#if otpLogin.userOtpCredentials?size gt 1>
                <#-- One radio per authenticator: Tab reaches the group, arrow keys move between devices, Space selects. -->
                <#-- Keep the server's choice; with none, the first device is checked so one radio is always selected. -->
                <#assign otpSelectedId=(otpLogin.selectedCredentialId!'')>
                <#if !otpLogin.userOtpCredentials?filter(c -> c.id == otpSelectedId)?has_content>
                    <#assign otpSelectedId=otpLogin.userOtpCredentials[0].id>
                </#if>
                <fieldset id="kc-otp-credentials" class="${properties.kcFormGroupClass!} sq-otp-credentials">
                    <legend class="sq-visually-hidden">${msg("akunSqOtpDeviceLegend")}</legend>
                    <div class="${properties.kcInputWrapperClass!}">
                        <#list otpLogin.userOtpCredentials as otpCredential>
                            <#assign otpSelected=(otpCredential.id == otpSelectedId)>
                            <label id="kc-otp-credential-${otpCredential?index}" for="kc-otp-credential-input-${otpCredential?index}"
                                   class="${properties.kcLoginOTPListClass!} sq-otp-credential<#if otpSelected> ${properties.kcLoginOTPListSelectedClass!}</#if>">
                                <input id="kc-otp-credential-input-${otpCredential?index}" class="sq-visually-hidden" type="radio"
                                       name="selectedCredentialId" value="${otpCredential.id}"<#if otpSelected> checked</#if>>
                                <span class="${properties.kcLoginOTPListItemHeaderClass!}">
                                    <span class="${properties.kcLoginOTPListItemIconBodyClass!}">
                                      <i class="${properties.kcLoginOTPListItemIconClass!}" aria-hidden="true"></i>
                                    </span>
                                    <span class="${properties.kcLoginOTPListItemTitleClass!}">${otpCredential.userLabel}</span>
                                </span>
                            </label>
                        </#list>
                    </div>
                </fieldset>
            <#else>
                <input id="selectedCredentialId" type="hidden" name="selectedCredentialId" value="${otpLogin.selectedCredentialId!''}">
            </#if>

            <@field.group name="otp" label=msg("loginTotpOneTime") error="">
                <span class="${properties.kcInputClass!} <#if otpError?has_content>${properties.kcError!}</#if>">
                    <input id="otp" name="otp" value="" type="text" inputmode="numeric" pattern="[0-9]*"
                           autocomplete="one-time-code" autocapitalize="none" spellcheck="false" autofocus
                           <#if otpError?has_content>aria-invalid="true" aria-describedby="otp-error"</#if>/>
                </span>
                <#if otpError?has_content>
                    <div class="${properties.kcFormHelperTextClass!}" aria-live="polite">
                        <div class="${properties.kcInputHelperTextClass!}">
                            <div id="otp-error" class="${properties.kcInputHelperTextItemClass!} ${properties.kcError!}">
                                <span class="${properties.kcInputErrorMessageClass!}">${otpError}</span>
                            </div>
                        </div>
                    </div>
                </#if>
            </@field.group>

            <div class="${properties.kcFormGroupClass!}">
                <label for="trustDevice">
                    <input id="trustDevice" name="trustDevice" type="checkbox">
                    ${msg("trustedDeviceLabel")}
                </label>
            </div>

            <@buttons.actionGroup>
                <@buttons.button id="kc-login" name="login" label="doVerify" />
            </@buttons.actionGroup>
        </form>
        <style>
            .sq-visually-hidden { position: absolute !important; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
            .sq-otp-credentials { border: 0; padding: 0; min-width: 0; }
            .sq-otp-credential { position: relative; cursor: pointer; }
            .sq-otp-credential:focus-within { outline: 2px solid currentColor; outline-offset: 2px; }
        </style>
        <#if otpLogin.userOtpCredentials?size gt 1>
        <script>
            <#outputformat "JavaScript">
            (function () {
                var selectedClass = ${properties.kcLoginOTPListSelectedClass!?c};
                var radios = document.querySelectorAll('#kc-otp-credentials input[name="selectedCredentialId"]');
                function sync() {
                    radios.forEach(function (radio) {
                        var tile = radio.closest("label");
                        if (selectedClass && tile) {
                            tile.classList.toggle(selectedClass, radio.checked);
                        }
                    });
                }
                radios.forEach(function (radio) { radio.addEventListener("change", sync); });
                sync();
            })();
            </#outputformat>
        </script>
        </#if>
    </#if>
</@layout.registrationLayout>
