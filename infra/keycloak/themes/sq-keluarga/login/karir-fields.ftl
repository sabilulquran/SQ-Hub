<#-- Fields shared by the Keluarga pages (realm sq-keluarga). Sign-in and "Lupa kata sandi" take a WhatsApp number or an email, field "identifier"; registration asks for the nomor KK, field "kk" (ADR-0010 as amended 2026-11-06). Values are escaped by FreeMarker's HTML output format.
     This file replaces sq-karir's karir-fields.ftl for this theme, so it carries the same helper macros (describedBy,
     fieldError, linkError, code): each field renders its own error element (id "<name>-error") so the input can name
     it in aria-describedby, and aria-invalid is only written when the field has an error. -->
<#import "field.ftl" as field>

<#-- aria-describedby / aria-invalid attributes for an input: help text first, then the error when there is one. -->
<#macro describedBy name key=name help=false><#local hasError=messagesPerField.existsError(key)><#if help || hasError> aria-describedby="<#if help>${name}-help</#if><#if help && hasError> </#if><#if hasError>${name}-error</#if>"</#if><#if hasError> aria-invalid="true"</#if></#macro>

<#-- Error under a field, styled like keycloak.v2 field.group's own error. -->
<#macro fieldError name key=name>
  <#if messagesPerField.existsError(key)>
    <div class="${properties.kcFormHelperTextClass!}" aria-live="polite">
      <div class="${properties.kcInputHelperTextClass!}">
        <div id="${name}-error" class="${properties.kcInputHelperTextItemClass!} ${properties.kcError!}">
          <span class="${properties.kcInputErrorMessageClass!}">${messagesPerField.get(key)}</span>
        </div>
      </div>
    </div>
  </#if>
</#macro>

<#-- Points another input (the password, whose macro belongs to keycloak.v2) at a field's error. -->
<#macro linkError input name key=name>
  <#if messagesPerField.existsError(key)>
    <script>
      <#outputformat "JavaScript">
      (function () {
        var input = document.getElementById(${input?c});
        if (!input || !document.getElementById(${(name + "-error")?c})) { return; }
        var ids = (input.getAttribute("aria-describedby") || "").split(" ").filter(Boolean);
        if (ids.indexOf(${(name + "-error")?c}) < 0) { ids.push(${(name + "-error")?c}); }
        input.setAttribute("aria-describedby", ids.join(" "));
        input.setAttribute("aria-invalid", "true");
      })();
      </#outputformat>
    </script>
  </#if>
</#macro>

<#macro nik value="" autofocus=true>
  <@field.group name="kk" label=msg("karirNikLabel") error="">
    <span class="${properties.kcInputClass} <#if messagesPerField.existsError('kk')>${properties.kcError}</#if>">
      <input id="kk" name="kk" value="${value}" type="text" inputmode="numeric" maxlength="24"
             autocomplete="username" spellcheck="false" <#if autofocus>autofocus</#if>
             <@describedBy name="kk" help=true/>/>
    </span>
    <p id="kk-help" class="sq-karir-help">${msg("karirNikHelp")}</p>
    <@fieldError name="kk"/>
  </@field.group>
</#macro>

<#macro identifier value="" autofocus=true>
  <@field.group name="identifier" label=msg("keluargaIdentifierLabel") error="">
    <span class="${properties.kcInputClass} <#if messagesPerField.existsError('identifier')>${properties.kcError}</#if>">
      <input id="identifier" name="identifier" value="${value}" type="text" maxlength="255"
             autocomplete="username" autocapitalize="none" spellcheck="false" <#if autofocus>autofocus</#if>
             <@describedBy name="identifier" help=true/>/>
    </span>
    <p id="identifier-help" class="sq-karir-help">${msg("keluargaIdentifierHelp")}</p>
    <@fieldError name="identifier"/>
  </@field.group>
</#macro>

<#-- One-time code sent by WhatsApp or email (6 digits). The form is novalidate, so pattern is only a hint. -->
<#macro code>
  <@field.group name="code" label=msg("karirCodeLabel") error="">
    <span class="${properties.kcInputClass} <#if messagesPerField.existsError('code')>${properties.kcError}</#if>">
      <input id="code" name="code" value="" type="text" inputmode="numeric" pattern="[0-9]*"
             autocomplete="one-time-code" autocapitalize="none" spellcheck="false" autofocus
             <@describedBy name="code"/>/>
    </span>
    <@fieldError name="code"/>
  </@field.group>
</#macro>

<#macro turnstile>
  <#if karirTurnstileRequired?? && karirTurnstileRequired>
    <#if karirTurnstileSiteKey??>
      <div class="sq-karir-turnstile">
        <div class="cf-turnstile" data-sitekey="${karirTurnstileSiteKey}" data-language="id" data-theme="auto" data-size="flexible"></div>
      </div>
      <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
    <#else>
      <p class="sq-karir-help">${msg("karirTurnstileUnavailable")}</p>
    </#if>
  </#if>
</#macro>
