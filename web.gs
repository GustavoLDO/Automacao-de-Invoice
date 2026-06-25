/**
 * Web App Layer — InvoiceGen
 *
 * Onde este arquivo fica:
 * - Cole em Extensoes > Apps Script da planilha `configuracao_invoice`, ao lado de Code_v2_modular.gs.
 *
 * O que ele faz:
 * - doGet(e)  -> serve a tela HTML do InvoiceGen (HtmlService -> index.html).
 * - doPost(e) -> recebe link do Drive (arquivo Bizneo / folha de pagamento),
 *                valida acesso por dominio Workspace,
 *                chama generateInvoicesFromInputFolder_core_() (Code_v2_modular.gs),
 *                retorna JSON com estatisticas + link da pasta de output.
 *
 * Configuracao (Script Properties — Apps Script > Project Settings > Script Properties):
 * - ALLOWED_DOMAIN     (obrigatorio)   Ex: superinfoproducts.com
 * - ALLOWED_EMAILS     (opcional)      CSV de emails que tambem podem acessar fora do dominio (deixe vazio para nao usar).
 * - APP_VERSION        (opcional)      String exibida no badge da UI. Padrao "v1.0".
 *
 * Deploy:
 * - Apps Script > Deploy > New deployment > Web app
 *   - Execute as: User accessing the web app
 *   - Who has access: Anyone within <dominio>
 * - Copie a URL /exec resultante.
 *
 * Seguranca:
 * - doPost rejeita qualquer chamada sem Session.getActiveUser() valido OU fora do dominio configurado.
 * - Validacao do link: aceita somente URLs google.com/drive | docs.google.com.
 */

var WEBAPP_CONFIG = {
  allowedDomainKey: 'ALLOWED_DOMAIN',
  allowedEmailsKey: 'ALLOWED_EMAILS',
  appVersionKey: 'APP_VERSION',
  defaultVersion: 'v1.0'
};

/**
 * GET -> serve a tela do InvoiceGen.
 */
function doGet(e) {
  try {
    enforceAccess_();
  } catch (err) {
    return renderForbidden_(getErrorMessage_(err));
  }

  return HtmlService.createTemplateFromFile('index')
    .evaluate()
    .setTitle('InvoiceGen — Setor Financeiro')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * POST -> processa link e gera invoices.
 *
 * Body esperado (JSON):
 *   { "link": "https://drive.google.com/file/d/..." }
 *
 * Response JSON:
 *   {
 *     ok: true,
 *     status: "ok" | "partial" | "error",
 *     run_id, generated, failed, skipped,
 *     output_folder_url, output_folder_name,
 *     control_sheet_url,
 *     input_file_name, input_file_id,
 *     generated_by_email,
 *     errors: [{ row, message }]
 *   }
 */
function doPost(e) {
  var userEmail = '';
  try {
    userEmail = enforceAccess_();
  } catch (err) {
    return jsonResponse_({
      ok: false,
      status: 'forbidden',
      error: getErrorMessage_(err)
    });
  }

  var payload;
  try {
    payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return jsonResponse_({
      ok: false,
      status: 'bad_request',
      error: 'Body invalido. Esperado JSON com { "link": "..." }.'
    });
  }

  if (payload && payload.action === 'send') {
    try {
      var sendResult = sendInvoicesByEmail_core_({ triggerSource: 'webapp', userEmail: userEmail });
      return jsonResponse_({ ok: true, status: 'ok', sent: sendResult.sent, failed: sendResult.failed, skipped: sendResult.skipped });
    } catch (err) {
      return jsonResponse_({ ok: false, status: 'error', error: getErrorMessage_(err) });
    }
  }

  var link = String(payload.link || '').trim();
  if (!link) {
    return jsonResponse_({
      ok: false,
      status: 'bad_request',
      error: 'Campo "link" obrigatorio.'
    });
  }

  var fileId;
  try {
    fileId = extractDriveFileId_(link);
  } catch (err) {
    return jsonResponse_({
      ok: false,
      status: 'bad_request',
      error: getErrorMessage_(err)
    });
  }

  try {
    var result = generateInvoicesFromInputFolder_core_({
      overrideFileId: fileId,
      triggerSource: 'webapp',
      userEmail: userEmail
    });

    var status = result.failed === 0
      ? 'ok'
      : (result.generated > 0 ? 'partial' : 'error');

    return jsonResponse_({
      ok: result.generated > 0 || (result.generated === 0 && result.failed === 0),
      status: status,
      run_id: result.runId,
      generated: result.generated,
      failed: result.failed,
      skipped: result.skipped,
      input_file_name: result.inputFileName,
      input_file_id: result.inputFileId,
      input_sheet_name: result.inputSheetName,
      output_folder_url: result.outputFolderUrl,
      output_folder_name: result.outputFolderName,
      control_sheet_url: result.controlSheetUrl,
      generated_by_email: result.generatedByEmail,
      errors: result.errors || []
    });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      status: 'error',
      error: getErrorMessage_(err)
    });
  }
}

/**
 * Verifica se o usuario autenticado pode acessar o Web App.
 * Retorna o email autorizado ou lanca excecao.
 */
function enforceAccess_() {
  var email = (Session.getActiveUser().getEmail() || '').toLowerCase();
  if (!email) {
    throw new Error('Sessao sem email reconhecido. Abra o app autenticado com a conta corporativa.');
  }

  var props = PropertiesService.getScriptProperties();
  var allowedDomain = String(props.getProperty(WEBAPP_CONFIG.allowedDomainKey) || '').toLowerCase().trim();
  var allowedEmailsRaw = String(props.getProperty(WEBAPP_CONFIG.allowedEmailsKey) || '').toLowerCase().trim();

  if (!allowedDomain && !allowedEmailsRaw) {
    throw new Error('Web App nao configurado. Defina ALLOWED_DOMAIN em Script Properties.');
  }

  if (allowedDomain) {
    var domain = email.split('@')[1] || '';
    if (domain === allowedDomain) return email;
  }

  if (allowedEmailsRaw) {
    var allowedEmails = allowedEmailsRaw.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    if (allowedEmails.indexOf(email) !== -1) return email;
  }

  throw new Error('Acesso negado para ' + email + '.');
}

/**
 * Extrai ID de arquivo Drive a partir de varios formatos de URL.
 * Aceita: /file/d/<id>/..., /document/d/<id>/..., /spreadsheets/d/<id>/..., ?id=<id>.
 * Retorna ID puro (>=25 chars) ou lanca erro.
 */
function extractDriveFileId_(value) {
  var text = String(value || '').trim();
  if (!text) throw new Error('Link vazio.');

  if (!/^https?:\/\/(drive\.google\.com|docs\.google\.com)/i.test(text)) {
    throw new Error('Link nao pertence ao Google Drive. Cole uma URL drive.google.com ou docs.google.com.');
  }

  var patterns = [
    /\/file\/d\/([-\w]{25,})/,
    /\/document\/d\/([-\w]{25,})/,
    /\/spreadsheets\/d\/([-\w]{25,})/,
    /\/presentation\/d\/([-\w]{25,})/,
    /[?&]id=([-\w]{25,})/
  ];
  for (var i = 0; i < patterns.length; i++) {
    var match = text.match(patterns[i]);
    if (match) return match[1];
  }

  var raw = text.match(/[-\w]{25,}/);
  if (raw) return raw[0];

  throw new Error('Nao consegui extrair ID Drive deste link.');
}

/**
 * Helper acessivel pelo HTML via scriptlet (<?= getAppVersion_() ?>).
 */
function getAppVersion_() {
  return PropertiesService.getScriptProperties().getProperty(WEBAPP_CONFIG.appVersionKey) || WEBAPP_CONFIG.defaultVersion;
}

/**
 * Helper acessivel pelo HTML para mostrar email autenticado.
 */
function getCurrentUserEmail() {
  try {
    enforceAccess_();
    return Session.getActiveUser().getEmail() || '';
  } catch (err) {
    return '';
  }
}

/**
 * Chamada server-side via google.script.run.generateInvoiceFromLink(link).
 * Alternativa ao doPost (mesma origem, sem CORS, com autenticacao Google automatica).
 */
function generateInvoiceFromLink(link) {
  var userEmail = enforceAccess_();
  try {
    var fileId = extractDriveFileId_(link);
    var result = generateInvoicesFromInputFolder_core_({
      overrideFileId: fileId,
      triggerSource: 'webapp',
      userEmail: userEmail
    });
    return {
      run_id: result.runId,
      generated: result.generated,
      failed: result.failed,
      skipped: result.skipped,
      input_file_name: result.inputFileName,
      output_folder_url: result.outputFolderUrl,
      output_folder_name: result.outputFolderName,
      control_sheet_url: result.controlSheetUrl,
      generated_by_email: result.generatedByEmail,
      errors: result.errors || []
    };
  } catch (err) {
    // log server-side para investigar quando o browser mostra tela em branco
    writeDebugLog_({ event: 'generate-error', user: userEmail, error: getErrorMessage_(err) });
    throw err;
  }
}

/**
 * Chamada server-side via google.script.run.sendInvoicesByEmail_web().
 * Envia os PDFs 'Gerado' pendentes para o e-mail do prestador.
 * Exige enforceAccess_ (dominio Workspace) — fail-closed.
 */
function sendInvoicesByEmail_web() {
  enforceAccess_();
  return sendInvoicesByEmail_core_({
    triggerSource: 'webapp',
    userEmail: Session.getActiveUser().getEmail() || ''
  });
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function renderForbidden_(reason) {
  var html = HtmlService.createHtmlOutput(
    '<!doctype html><html><head><meta charset="utf-8">' +
    '<style>body{font-family:-apple-system,Segoe UI,sans-serif;background:#f8fafc;color:#0f172a;' +
    'display:flex;align-items:center;justify-content:center;height:100vh;margin:0}' +
    '.card{max-width:520px;background:#fff;padding:32px;border-radius:12px;' +
    'box-shadow:0 1px 3px rgba(0,0,0,.08),0 8px 24px rgba(15,23,42,.06);text-align:center}' +
    'h1{margin:0 0 12px;font-size:20px;color:#b91c1c}' +
    'p{margin:0;color:#475569;line-height:1.5}</style></head>' +
    '<body><div class="card"><h1>Acesso negado</h1>' +
    '<p>' + (reason || 'Voce nao tem permissao para acessar este recurso.') + '</p></div></body></html>'
  );
  return html.setTitle('Acesso negado').setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
