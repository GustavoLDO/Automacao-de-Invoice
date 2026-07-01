/**
 * Automacao de Invoices v2
 *
 * Onde este script fica:
 * - Cole este arquivo em Extensoes > Apps Script, dentro da planilha configuracao_invoice.
 *
 * Abas esperadas na planilha configuracao_invoice:
 * - config: configuracoes gerais em formato Campo | Valor.
 * - de-para: relacao entre campo canonico do invoice e cabecalho do arquivo de input.
 * - input: configuracao do arquivo Bizneo usado no processamento atual.
 * - controle: criada automaticamente, caso ainda nao exista.
 *
 * Pastas esperadas no Drive:
 * - input_folder_id: pasta onde fica o arquivo Bizneo, usada apenas como fallback.
 * - output_folder_id: pasta onde os PDFs gerados serao salvos.
 *
 * Desenho da automacao:
 * - O arquivo Bizneo e tratado como insumo bruto. Nenhuma coluna e apagada.
 * - So os campos mapeados na aba de-para entram no invoice.
 * - Status, tentativas, erros e links ficam na aba controle.
 */

const APP = {
  menuName: 'Invoices',
  sheets: {
    config: 'config',
    input: 'input',
    mappingAliases: ['de-para', 'de_para', 'De-Para', 'De Para'],
    control: 'controle'
  },
  configKeys: {
    templateDocId: 'template_doc_id',
    inputFolderId: 'input_folder_id',
    outputFolderId: 'output_folder_id',
    inputFileId: 'input_file_id',
    inputSheetName: 'input_sheet_name'
  },
  controlHeaders: [
    'run_id',
    'competence',
    'attempt',
    'input_file_name',
    'input_file_id',
    'input_sheet_name',
    'input_row_number',
    'invoice_number',
    'provider_name',
    'provider_document_pix',
    'provider_email',
    'total_amount',
    'pdf_file_name',
    'pdf_url',
    'status',
    'generated_at',
    'generated_by_email',
    'trigger_source',
    'error_message',
    'email_sent'
  ],
  requiredCanonicalFields: [
    'provider_name',
    'provider_document_pix',
    'provider_email',
    'service_description',
    'total_amount',
    'competence'
  ],
  optionalCanonicalFields: [
    'provider_internal_id'
  ],
  status: {
    generated: 'Gerado',
    error: 'Erro',
    skipped: 'Ignorado',
    sent: 'Enviado'
  }
};

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu(APP.menuName)
    .addItem('Validar configuracao', 'validateInvoiceConfiguration')
    .addItem('Gerar invoices do input', 'generateInvoicesFromInputFolder')
    .addSeparator()
    .addItem('Enviar invoices por email', 'sendInvoicesByEmail_menu')
    .addSeparator()
    .addItem('Abrir aba controle', 'openControlSheet')
    .addToUi();
}

/**
 * Valida config, de-para, template, pastas e arquivo de input.
 */
function validateInvoiceConfiguration() {
  const context = loadContext_();
  assertGoogleDocsTemplate_(context.config.template_doc_id);
  const input = findInputSpreadsheet_(context.config, context.inputSettings);
  const inputSheet = getInputSheet_(input.spreadsheet, context.inputSettings);
  const inputHeaders = getHeaderMap_(inputSheet);
  validateMappingAgainstInput_(context.mapping, inputHeaders);

  SpreadsheetApp.getUi().alert(
    [
      'Configuracao valida.',
      `Input: ${input.file.getName()}`,
      `Aba input: ${inputSheet.getName()}`,
      `Template: ${DriveApp.getFileById(context.config.template_doc_id).getName()}`,
      `Output: ${DriveApp.getFolderById(context.config.output_folder_id).getName()}`
    ].join('\n')
  );
}

/**
 * Fluxo principal acionado pelo menu da planilha. Mantem alerta UI nativo.
 */
function generateInvoicesFromInputFolder() {
  const result = generateInvoicesFromInputFolder_core_({
    overrideFileId: null,
    triggerSource: 'menu',
    userEmail: Session.getActiveUser().getEmail() || ''
  });
  SpreadsheetApp.getUi().alert(
    `Processo concluido.\nGerados: ${result.generated}\nIgnorados: ${result.skipped}\nErros: ${result.failed}`
  );
}

/**
 * Core: gera invoices e retorna objeto com estatisticas (sem chamadas UI).
 * Usado tanto pelo menu quanto pelo Web App (webapp.gs).
 *
 * @param {Object} options
 * @param {string|null} options.overrideFileId   ID Drive do arquivo Bizneo a processar (override da aba input).
 * @param {string} options.triggerSource         "menu" | "webapp" | "trigger".
 * @param {string} options.userEmail             Email do usuario que disparou (audit).
 * @return {Object} { generated, failed, skipped, runId, outputFolderUrl, controlSheetUrl,
 *                    inputFileName, inputFileId, errors[] }
 */
function generateInvoicesFromInputFolder_core_(options) {
  options = options || {};
  const overrideFileId = options.overrideFileId || null;
  const triggerSource = options.triggerSource || 'menu';
  const userEmail = options.userEmail || '';

  const context = loadContext_();

  if (overrideFileId) {
    context.inputSettings = context.inputSettings || {};
    context.inputSettings.input_file_id = overrideFileId;
  }

  assertGoogleDocsTemplate_(context.config.template_doc_id);
  const input = findInputSpreadsheet_(context.config, context.inputSettings);
  const inputSheet = getInputSheet_(input.spreadsheet, context.inputSettings);
  const inputHeaders = getHeaderMap_(inputSheet);
  validateMappingAgainstInput_(context.mapping, inputHeaders);

  const controlSheet = ensureControlSheet_();
  const templateFile = DriveApp.getFileById(context.config.template_doc_id);
  const outputFolder = DriveApp.getFolderById(context.config.output_folder_id);
  const runId = buildRunId_();
  const now = new Date();

  const values = inputSheet.getDataRange().getValues();
  let generated = 0;
  let failed = 0;
  let skipped = 0;
  const errors = [];

  for (let rowIndex = 1; rowIndex < values.length; rowIndex++) {
    const sourceRow = values[rowIndex];
    const inputRowNumber = rowIndex + 1;

    if (isBlankRow_(sourceRow)) {
      skipped++;
      continue;
    }

    try {
      const canonical = buildCanonicalRecord_(sourceRow, inputHeaders, context.mapping);
      validateRequiredCanonical_(canonical);

      const attempt = nextAttempt_(controlSheet, canonical, input.file.getId(), inputRowNumber);
      const invoiceNumber = buildInvoiceNumber_(canonical, attempt);
      const templateData = buildTemplateData_(canonical, context.config, invoiceNumber, now);
      const pdf = createPdfFromTemplate_(templateFile, outputFolder, templateData);

      appendControlRow_(controlSheet, {
        run_id: runId,
        competence: canonical.competence,
        attempt: attempt,
        input_file_name: input.file.getName(),
        input_file_id: input.file.getId(),
        input_sheet_name: inputSheet.getName(),
        input_row_number: inputRowNumber,
        invoice_number: invoiceNumber,
        provider_name: canonical.provider_name,
        provider_document_pix: canonical.provider_document_pix,
        provider_email: canonical.provider_email,
        total_amount: canonical.total_amount,
        pdf_file_name: pdf.getName(),
        pdf_url: pdf.getUrl(),
        status: APP.status.generated,
        generated_at: now,
        generated_by_email: userEmail,
        trigger_source: triggerSource,
        error_message: ''
      });

      generated++;
    } catch (err) {
      const errMsg = getErrorMessage_(err);
      appendControlRow_(controlSheet, {
        run_id: runId,
        competence: '',
        attempt: '',
        input_file_name: input.file.getName(),
        input_file_id: input.file.getId(),
        input_sheet_name: inputSheet.getName(),
        input_row_number: inputRowNumber,
        invoice_number: '',
        provider_name: '',
        provider_document_pix: '',
        provider_email: '',
        total_amount: '',
        pdf_file_name: '',
        pdf_url: '',
        status: APP.status.error,
        generated_at: now,
        generated_by_email: userEmail,
        trigger_source: triggerSource,
        error_message: errMsg
      });
      errors.push({ row: inputRowNumber, message: errMsg });
      failed++;
    }
  }

  return {
    runId: runId,
    generated: generated,
    failed: failed,
    skipped: skipped,
    inputFileName: input.file.getName(),
    inputFileId: input.file.getId(),
    inputSheetName: inputSheet.getName(),
    outputFolderUrl: outputFolder.getUrl(),
    outputFolderName: outputFolder.getName(),
    controlSheetUrl: SpreadsheetApp.getActiveSpreadsheet().getUrl() + '#gid=' + controlSheet.getSheetId(),
    errors: errors,
    generatedByEmail: userEmail,
    triggerSource: triggerSource
  };
}

function openControlSheet() {
  const sheet = ensureControlSheet_();
  SpreadsheetApp.getActiveSpreadsheet().setActiveSheet(sheet);
}

/**
 * Carrega config, input e de-para da planilha configuracao_invoice.
 */
function loadContext_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return {
    spreadsheet: ss,
    config: loadConfig_(ss),
    inputSettings: loadInputSettings_(ss),
    mapping: loadMapping_(ss)
  };
}

function loadConfig_(ss) {
  const sheet = ss.getSheetByName(APP.sheets.config);
  if (!sheet) {
    throw new Error(`Aba obrigatoria nao encontrada: ${APP.sheets.config}`);
  }

  const values = sheet.getDataRange().getValues();
  const config = {};
  for (let i = 1; i < values.length; i++) {
    const key = normalizeKey_(values[i][0]);
    const value = values[i][1];
    if (key) config[key] = value;
  }

  requireConfig_(config, [
    'company_name',
    'company_legal_name',
    'company_tax_id_label',
    'company_tax_id',
    'company_address_line_1',
    'company_city',
    'company_state',
    'company_zip_code',
    'company_country',
    'company_email',
    'payment_terms',
    'invoice_language',
    APP.configKeys.templateDocId,
    APP.configKeys.outputFolderId
  ]);

  config.template_doc_id = extractDriveId_(config.template_doc_id);
  if (!isBlank_(config.input_folder_id)) {
    config.input_folder_id = extractDriveId_(config.input_folder_id);
  }
  config.output_folder_id = extractDriveId_(config.output_folder_id);

  return config;
}

function loadInputSettings_(ss) {
  const sheet = ss.getSheetByName(APP.sheets.input);
  if (!sheet) {
    return {};
  }

  const values = sheet.getDataRange().getValues();
  const settings = {};
  for (let i = 1; i < values.length; i++) {
    const key = normalizeKey_(values[i][0]);
    const value = values[i][1];
    if (key) settings[key] = value;
  }

  if (!isBlank_(settings.input_file_id)) {
    settings.input_file_id = extractDriveId_(settings.input_file_id);
  }

  return settings;
}

function loadMapping_(ss) {
  const sheet = findSheetByNames_(ss, APP.sheets.mappingAliases);
  if (!sheet) {
    throw new Error(`Aba de-para nao encontrada. Nomes aceitos: ${APP.sheets.mappingAliases.join(', ')}`);
  }

  const values = sheet.getDataRange().getValues();
  if (values.length < 2) {
    throw new Error('Aba de-para esta vazia.');
  }

  const header = values[0].map((value) => normalizeKey_(value));
  const canonicalIdx = header.indexOf('campo_canonico');
  const inputIdx = header.indexOf('coluna_input');
  const requiredIdx = header.indexOf('obrigatorio');

  if (canonicalIdx === -1 || inputIdx === -1) {
    throw new Error('Aba de-para precisa ter colunas "Campo canonico" e "Coluna input".');
  }

  const mapping = {};
  for (let i = 1; i < values.length; i++) {
    const canonical = normalizeKey_(values[i][canonicalIdx]);
    const inputColumn = String(values[i][inputIdx] || '').trim();
    const required = requiredIdx === -1 ? true : isYes_(values[i][requiredIdx]);

    if (!canonical || !inputColumn) continue;
    mapping[canonical] = {
      canonical: canonical,
      inputColumn: inputColumn,
      required: required
    };
  }

  APP.requiredCanonicalFields.forEach((field) => {
    if (!mapping[field]) {
      throw new Error(`Campo canonico obrigatorio ausente no de-para: ${field}`);
    }
  });

  return mapping;
}

function findInputSpreadsheet_(config, inputSettings) {
  if (inputSettings && inputSettings.input_file_id) {
    const file = DriveApp.getFileById(inputSettings.input_file_id);
    if (!isSpreadsheetMime_(file.getMimeType())) {
      throw new Error(`Arquivo indicado na aba input nao e Google Sheets/XLSX: ${file.getName()}`);
    }

    if (file.getMimeType() === MimeType.GOOGLE_SHEETS) {
      return {
        file: file,
        spreadsheet: SpreadsheetApp.openById(file.getId())
      };
    }

    const converted = convertXlsxToGoogleSheet_(file);
    return {
      file: converted.file,
      spreadsheet: converted.spreadsheet
    };
  }

  if (isBlank_(config.input_folder_id)) {
    throw new Error('Nenhum input_file_id na aba input e nenhum input_folder_id na aba config.');
  }

  const folder = DriveApp.getFolderById(config.input_folder_id);
  const candidates = [];
  const files = folder.getFiles();

  while (files.hasNext()) {
    const file = files.next();
    const mime = file.getMimeType();
    if (isSpreadsheetMime_(mime)) {
      candidates.push(file);
    }
  }

  if (!candidates.length) {
    throw new Error('Nenhum arquivo Google Sheets/XLSX encontrado na pasta input.');
  }

  candidates.sort((a, b) => b.getLastUpdated().getTime() - a.getLastUpdated().getTime());
  const file = candidates[0];

  if (file.getMimeType() === MimeType.GOOGLE_SHEETS) {
    return {
      file: file,
      spreadsheet: SpreadsheetApp.openById(file.getId())
    };
  }

  // Arquivos XLSX precisam ser convertidos para Google Sheets antes de o SpreadsheetApp conseguir ler.
  const converted = convertXlsxToGoogleSheet_(file);
  return {
    file: converted.file,
    spreadsheet: converted.spreadsheet
  };
}

function convertXlsxToGoogleSheet_(file) {
  if (typeof Drive === 'undefined' || !Drive.Files) {
    throw new Error(
      'O input e XLSX. Ative o servico avancado "Drive API" no Apps Script ou indique uma versao Google Sheets do arquivo na aba input.'
    );
  }

  const parents = file.getParents();
  const parent = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  const name = stripExtension_(file.getName()) + ' - converted';

  const resource = {
    title: name,
    mimeType: MimeType.GOOGLE_SHEETS,
    parents: [{ id: parent.getId() }]
  };

  const convertedFile = Drive.Files.copy(resource, file.getId());
  const convertedDriveFile = DriveApp.getFileById(convertedFile.id);

  return {
    file: convertedDriveFile,
    spreadsheet: SpreadsheetApp.openById(convertedFile.id)
  };
}

function getInputSheet_(spreadsheet, inputSettings) {
  const configuredName = String((inputSettings && inputSettings.input_sheet_name) || '').trim();
  if (configuredName) {
    const sheet = spreadsheet.getSheetByName(configuredName);
    if (!sheet) throw new Error(`Aba input nao encontrada: ${configuredName}`);
    return sheet;
  }
  return spreadsheet.getSheets()[0];
}

function validateMappingAgainstInput_(mapping, inputHeaders) {
  Object.keys(mapping).forEach((canonical) => {
    const inputColumn = mapping[canonical].inputColumn;
    if (inputHeaders[normalizeHeader_(inputColumn)] == null && mapping[canonical].required) {
      throw new Error(`Coluna obrigatoria do input nao encontrada: ${inputColumn} (${canonical})`);
    }
  });
}

function buildCanonicalRecord_(row, inputHeaders, mapping) {
  const record = {};
  Object.keys(mapping).forEach((canonical) => {
    const inputColumn = mapping[canonical].inputColumn;
    record[canonical] = getRowValue_(row, inputHeaders, inputColumn);
  });
  return record;
}

function validateRequiredCanonical_(record) {
  APP.requiredCanonicalFields.forEach((field) => {
    if (isBlank_(record[field])) {
      throw new Error(`Campo obrigatorio vazio: ${field}`);
    }
  });
}

function buildTemplateData_(canonical, config, invoiceNumber, issueDate) {
  return {
    INVOICE_NUMBER: invoiceNumber,
    ISSUE_DATE: formatDate_(issueDate),
    COMPETENCE: String(canonical.competence),

    COMPANY_NAME: config.company_name,
    COMPANY_LEGAL_NAME: config.company_legal_name,
    COMPANY_TAX_ID_LABEL: config.company_tax_id_label,
    COMPANY_TAX_ID: config.company_tax_id,
    COMPANY_ADDRESS_LINE_1: config.company_address_line_1,
    COMPANY_CITY: config.company_city,
    COMPANY_STATE: config.company_state,
    COMPANY_ZIP_CODE: config.company_zip_code,
    COMPANY_COUNTRY: config.company_country,
    COMPANY_EMAIL: config.company_email,

    PROVIDER_NAME: canonical.provider_name,
    PROVIDER_DOCUMENT_PIX: canonical.provider_document_pix,
    PROVIDER_EMAIL: canonical.provider_email,
    SERVICE_DESCRIPTION: canonical.service_description,
    TOTAL_AMOUNT: formatMoney_(canonical.total_amount),
    PAYMENT_TERMS: config.payment_terms
  };
}

function createPdfFromTemplate_(templateFile, outputFolder, data) {
  if (templateFile.getMimeType() !== MimeType.GOOGLE_DOCS) {
    throw new Error(
      'O template precisa ser um Google Docs nativo. Abra o DOCX no Drive, use "Arquivo > Salvar como Documentos Google" e coloque a URL do novo arquivo em template_doc_id.'
    );
  }

  const docName = `${data.INVOICE_NUMBER} - ${sanitizeFileName_(data.PROVIDER_NAME)}`;
  const workingDoc = templateFile.makeCopy(docName, outputFolder);
  const doc = DocumentApp.openById(workingDoc.getId());
  const body = doc.getBody();

  Object.keys(data).forEach((key) => {
    body.replaceText(escapeRegExp_('{{' + key + '}}'), String(data[key] == null ? '' : data[key]));
  });

  doc.saveAndClose();

  const pdf = outputFolder.createFile(
    workingDoc.getBlob()
      .getAs(MimeType.PDF)
      .setName(docName + '.pdf')
  );

  workingDoc.setTrashed(true);
  return pdf;
}

function ensureControlSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(APP.sheets.control);
  if (!sheet) {
    sheet = ss.insertSheet(APP.sheets.control);
    sheet.getRange(1, 1, 1, APP.controlHeaders.length).setValues([APP.controlHeaders]);
    sheet.setFrozenRows(1);
  }

  const currentHeaders = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0];
  const existing = currentHeaders.map((value) => normalizeKey_(value));
  APP.controlHeaders.forEach((header) => {
    if (existing.indexOf(normalizeKey_(header)) === -1) {
      sheet.getRange(1, sheet.getLastColumn() + 1).setValue(header);
    }
  });

  return sheet;
}

function appendControlRow_(sheet, record) {
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const row = headers.map((header) => {
    const key = normalizeKey_(header);
    return record[key] == null ? '' : record[key];
  });
  sheet.appendRow(row);
}

function nextAttempt_(controlSheet, canonical, inputFileId, inputRowNumber) {
  const lastRow = controlSheet.getLastRow();
  if (lastRow < 2) return 1;

  const headers = controlSheet.getRange(1, 1, 1, controlSheet.getLastColumn()).getValues()[0];
  const headerMap = {};
  headers.forEach((header, index) => headerMap[normalizeKey_(header)] = index);
  const values = controlSheet.getRange(2, 1, lastRow - 1, controlSheet.getLastColumn()).getValues();

  let maxAttempt = 0;
  values.forEach((row) => {
    const sameInput = row[headerMap.input_file_id] === inputFileId;
    const sameRow = Number(row[headerMap.input_row_number]) === Number(inputRowNumber);
    const sameProvider = String(row[headerMap.provider_document_pix] || '') === String(canonical.provider_document_pix || '');
    const sameCompetence = String(row[headerMap.competence] || '') === String(canonical.competence || '');

    if ((sameInput && sameRow) || (sameProvider && sameCompetence)) {
      maxAttempt = Math.max(maxAttempt, Number(row[headerMap.attempt] || 0));
    }
  });

  return maxAttempt + 1;
}

function buildInvoiceNumber_(canonical, attempt) {
  const competenceKey = normalizeCompetenceForId_(canonical.competence);
  const providerKey = canonical.provider_internal_id
    ? String(canonical.provider_internal_id)
    : lastDigits_(canonical.provider_document_pix, 6);
  const suffix = attempt > 1 ? `-v${attempt}` : '';
  return `INV-${competenceKey}-${providerKey}${suffix}`;
}

function getHeaderMap_(sheet) {
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const map = {};
  headers.forEach((header, index) => {
    if (!isBlank_(header)) map[normalizeHeader_(header)] = index;
  });
  return map;
}

function getRowValue_(row, headerMap, headerName) {
  const index = headerMap[normalizeHeader_(headerName)];
  return index == null ? '' : row[index];
}

function findSheetByNames_(ss, names) {
  for (let i = 0; i < names.length; i++) {
    const sheet = ss.getSheetByName(names[i]);
    if (sheet) return sheet;
  }
  return null;
}

function requireConfig_(config, keys) {
  const missing = keys.filter((key) => isBlank_(config[normalizeKey_(key)]));
  if (missing.length) {
    throw new Error('Config obrigatoria ausente: ' + missing.join(', '));
  }
}

function assertGoogleDocsTemplate_(templateDocId) {
  const file = DriveApp.getFileById(templateDocId);
  if (file.getMimeType() !== MimeType.GOOGLE_DOCS) {
    throw new Error(
      `Template invalido: "${file.getName()}" nao e Google Docs nativo. Use "Arquivo > Salvar como Documentos Google" e atualize template_doc_id com a URL do arquivo convertido.`
    );
  }
}

function isSpreadsheetMime_(mime) {
  return mime === MimeType.GOOGLE_SHEETS ||
    mime === MimeType.MICROSOFT_EXCEL ||
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
}

function extractDriveId_(value) {
  const text = String(value || '').trim();
  const match = text.match(/[-\w]{25,}/);
  if (!match) throw new Error(`ID/URL do Drive invalido: ${text}`);
  return match[0];
}

function buildRunId_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd_HHmmss');
}

function normalizeCompetenceForId_(value) {
  const text = String(value || '').trim();
  const mmYYYY = text.match(/^(\d{1,2})[\/-](\d{4})$/);
  if (mmYYYY) return `${mmYYYY[2]}${String(mmYYYY[1]).padStart(2, '0')}`;

  const yyyyMM = text.match(/^(\d{4})[\/-](\d{1,2})$/);
  if (yyyyMM) return `${yyyyMM[1]}${String(yyyyMM[2]).padStart(2, '0')}`;

  return text.replace(/\D/g, '').slice(0, 6) || Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMM');
}

function formatDate_(date) {
  return Utilities.formatDate(date, Session.getScriptTimeZone(), 'dd/MM/yyyy');
}

function formatMoney_(value) {
  if (typeof value === 'number') {
    return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  const text = String(value || '').trim();
  if (!text) return '';
  if (/^R\$/i.test(text)) return text;
  return text;
}

function lastDigits_(value, count) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.slice(-count) || 'semid';
}

function stripExtension_(name) {
  return String(name || '').replace(/\.[^.]+$/, '');
}

function sanitizeFileName_(value) {
  return String(value || 'sem_nome')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp_(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeHeader_(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function normalizeKey_(value) {
  return normalizeHeader_(value)
    .replace(/-/g, '_')
    .replace(/\s+/g, '_');
}

function isYes_(value) {
  const text = normalizeHeader_(value);
  return ['sim', 'yes', 'true', '1', 'y'].indexOf(text) !== -1;
}

function isBlank_(value) {
  return value == null || String(value).trim() === '';
}

function isBlankRow_(row) {
  return row.every((value) => isBlank_(value));
}

function getErrorMessage_(err) {
  return err && err.message ? err.message : String(err);
}

/**
 * Converte valor para Date. Se ja eh Date, retorna.
 * Se eh string ou numero, tenta converter. Retorna null se falhar.
 */
function parseDate_(value) {
  if (value instanceof Date) return value;
  if (!value) return new Date(0); // data minima para comparacao
  
  try {
    const d = new Date(value);
    return isNaN(d.getTime()) ? new Date(0) : d;
  } catch (e) {
    return new Date(0);
  }
}

/* ============================================================================
 * Envio de invoices por e-mail (core + menu)
 * ----------------------------------------------------------------------------
 * Envia o PDF do invoice mais recente de cada prestador (provider_email).
 * Agrupa por prestador e seleciona apenas o invoice mais recente (generated_at).
 * Idempotente: pula linhas com email_sent='Sim'. Marca status='Enviado'.
 * Acionado pelo menu (usuario autenticado) ou pelo Web App (webapp.gs ->
 * sendInvoicesByEmail_web, que exige enforceAccess_ antes de chamar este core).
 * ==========================================================================*/

function sendInvoicesByEmail_menu() {
  const ui = SpreadsheetApp.getUi();
  const confirm = ui.alert(
    'Enviar invoices por e-mail',
    'Isto envia apenas o invoice MAIS RECENTE de cada prestador que ainda nao foi enviado. Continuar?',
    ui.ButtonSet.YES_NO
  );
  if (confirm !== ui.Button.YES) return;

  const result = sendInvoicesByEmail_core_({
    triggerSource: 'menu',
    userEmail: Session.getActiveUser().getEmail() || ''
  });
  ui.alert(`Envio concluido.\nEnviados: ${result.sent}\nErros: ${result.failed}\nIgnorados: ${result.skipped}`);
}

function sendInvoicesByEmail_core_(options) {
  options = options || {};
  const controlSheet = ensureControlSheet_();
  const lastRow = controlSheet.getLastRow();
  if (lastRow < 2) return { sent: 0, failed: 0, skipped: 0 };

  const headers = controlSheet.getRange(1, 1, 1, controlSheet.getLastColumn()).getValues()[0];
  const idx = {};
  headers.forEach((h, i) => idx[normalizeKey_(h)] = i);

  const required = ['status', 'pdf_url', 'provider_email', 'invoice_number', 'email_sent', 'error_message', 'generated_at', 'provider_name'];
  required.forEach((k) => { if (idx[k] == null) throw new Error(`Coluna ausente na aba controle: ${k}`); });

  const values = controlSheet.getRange(2, 1, lastRow - 1, controlSheet.getLastColumn()).getValues();

  // Agrupa invoices por provider_email e seleciona apenas o mais recente
  const groupedByProvider = {};
  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    const status = String(row[idx.status] || '').trim();
    const toEmail = String(row[idx.provider_email] || '').trim();
    const alreadySent = isYes_(row[idx.email_sent]);

    // Pula linhas que nao sao "Gerado" ou ja foram enviadas
    if (status !== APP.status.generated || alreadySent || !toEmail) {
      continue;
    }

    if (!groupedByProvider[toEmail]) {
      groupedByProvider[toEmail] = [];
    }
    
    groupedByProvider[toEmail].push({
      rowIndex: i,
      rowNumber: i + 2,
      row: row,
      generatedAt: parseDate_(row[idx.generated_at])
    });
  }

  // Para cada provider, seleciona apenas o invoice mais recente
  const invoicesToSend = [];
  for (const toEmail in groupedByProvider) {
    const invoices = groupedByProvider[toEmail];
    // Ordena por data gerada (decrescente) e pega o primeiro (mais recente)
    invoices.sort((a, b) => b.generatedAt - a.generatedAt);
    invoicesToSend.push(invoices[0]);
  }

  let sent = 0, failed = 0, skipped = 0;

  // Recalcula skipped: todas as outras linhas
  skipped = values.length - invoicesToSend.length;

  // Envia email apenas para o invoice mais recente de cada provider
  for (let j = 0; j < invoicesToSend.length; j++) {
    const item = invoicesToSend[j];
    const row = item.row;
    const rowNumber = item.rowNumber;

    const pdfUrl = String(row[idx.pdf_url] || '').trim();
    const toEmail = String(row[idx.provider_email] || '').trim();
    
    if (!pdfUrl) {
      controlSheet.getRange(rowNumber, idx.error_message + 1).setValue('PDF ausente');
      failed++;
      continue;
    }

    try {
      const fileId = extractDriveId_(pdfUrl);
      const pdfBlob = DriveApp.getFileById(fileId).getBlob();
      const invoiceNumber = String(row[idx.invoice_number] || '');
      const providerName = String(row[idx.provider_name] || 'Fornecedor');
      
      MailApp.sendEmail({
        to: toEmail,
        subject: `Invoice ${invoiceNumber}`,
        body: `Ola ${providerName},\n\nSegue em anexo a invoice ${invoiceNumber}.\n\nAtenciosamente.`,
        attachments: [pdfBlob]
      });
      controlSheet.getRange(rowNumber, idx.email_sent + 1).setValue('Sim');
      controlSheet.getRange(rowNumber, idx.status + 1).setValue(APP.status.sent);
      controlSheet.getRange(rowNumber, idx.error_message + 1).setValue('');
      sent++;
    } catch (err) {
      controlSheet.getRange(rowNumber, idx.error_message + 1).setValue(getErrorMessage_(err));
      failed++;
    }
  }

  return { sent: sent, failed: failed, skipped: skipped };
}

/* Log de diagnostico opcional: grava na aba 'debug_log' (ou Drive se DEBUG_FOLDER_ID
 * estiver setado em Script Properties). Use para investigar erro server-side quando
 * o browser mostra tela em branco. Nunca lanca excecao. */
function writeDebugLog_(obj) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (ss) {
      let sheet = ss.getSheetByName('debug_log');
      if (!sheet) {
        sheet = ss.insertSheet('debug_log');
        sheet.getRange(1, 1, 1, 5).setValues([['ts', 'event', 'user', 'message', 'payload']]);
        sheet.setFrozenRows(1);
      }
      sheet.appendRow([new Date(), obj.event || '', obj.user || '', obj.error || obj.message || '', JSON.stringify(obj.payload || obj.result || '')]);
      return;
    }
  } catch (e) { /* segue para Drive */ }
  try {
    const folderId = PropertiesService.getScriptProperties().getProperty('DEBUG_FOLDER_ID');
    const name = 'invoice-debug-' + buildRunId_() + '.txt';
    const text = JSON.stringify(obj, null, 2);
    if (folderId) DriveApp.getFolderById(folderId).createFile(name, text);
    else DriveApp.createFile(name, text);
  } catch (e) { /* desiste silenciosamente */ }
}
