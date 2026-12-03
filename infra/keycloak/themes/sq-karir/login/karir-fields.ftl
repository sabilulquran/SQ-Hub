<#-- Fields shared by the Karir pages. Values are escaped by FreeMarker's HTML output format.
     Each field renders its own error element (id "<name>-error") instead of handing the error to field.group, so the
     input can name it in aria-describedby; aria-invalid is only written when the field has an error.
     sq-keluarga keeps its own copy of this file with the same macros (login-otp-code.ftl imports it from either theme). -->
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

<#-- Points another input (the password, whose macro belongs to keycloak.v2) at a field's error, e.g. "NIK atau kata
     sandi salah" is shown under NIK but is about both inputs. -->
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
  <@field.group name="nik" label=msg("karirNikLabel") error="">
    <span class="${properties.kcInputClass} <#if messagesPerField.existsError('nik')>${properties.kcError}</#if>">
      <input id="nik" name="nik" value="${value}" type="text" inputmode="numeric" maxlength="24"
             autocomplete="username" spellcheck="false" <#if autofocus>autofocus</#if>
             <@describedBy name="nik" help=true/>/>
    </span>
    <p id="nik-help" class="sq-karir-help">${msg("karirNikHelp")}</p>
    <@fieldError name="nik"/>
  </@field.group>
</#macro>

<#-- One-time code sent by WhatsApp or email (6 digits, OtpState). The form is novalidate, so pattern is a hint for
     the keyboard and assistive tech, never a browser block. -->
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
