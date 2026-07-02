# Automação de Invoice v2

**Sistema automatizado para geração e distribuição de invoices em PDF** via Google Apps Script, integrando processamento em lote, validação de dados, rastreamento de auditoria e interface web segura.

---

## 📋 Índice

1. [Visão Geral](#visão-geral)
2. [Arquitetura](#arquitetura)
3. [Instalação e Configuração](#instalação-e-configuração)
4. [Fluxo de Processamento](#fluxo-de-processamento)
5. [Estrutura de Dados](#estrutura-de-dados)
6. [Referência de Componentes](#referência-de-componentes)
7. [API e Funções](#api-e-funções)
8. [Segurança](#segurança)
9. [Troubleshooting](#troubleshooting)

---

## Visão Geral

O sistema **Automação de Invoice v2** automatiza o processo de geração, validação e distribuição de faturas (invoices) em PDF. Ele processa dados brutos de um arquivo de origem (ex.: folha de pagamento Bizneo), valida informações obrigatórias, popula um template do Google Docs e distribui os PDFs gerados por email.

### Características principais

- ✅ **Processamento em lote**: processa múltiplas linhas de dados em uma única execução
- ✅ **Validação de dados**: garante integridade antes da geração de PDFs
- ✅ **Mapeamento flexível**: adapta-se a diferentes formatos de entrada via configuração
- ✅ **Rastreamento completo**: registro em aba `controle` com tentativas, erros e links
- ✅ **Interface web segura**: integração com Google Drive e validação por domínio Workspace
- ✅ **Envio automático por email**: distribui invoices após geração
- ✅ **Idempotência por attempt**: reutiliza números de invoice em retentativas

### Componentes

| Arquivo | Descrição |
|---------|-----------|
| **code.gs** | Lógica principal: validação, mapeamento, geração de PDFs, controle de auditoria |
| **web.gs** | Camada Web App: interface HTML, validação de acesso por domínio, orquestração |
| **index.html** | Interface visual: formulário de upload, status de processamento, links de saída |

---

## Arquitetura

```
┌─────────────────────────────────────────────────────────────┐
│ Google Sheets: configuracao_invoice (central de controle)   │
├─────────────────────────────────────────────────────────────┤
│ Abas:                                                       │
│  • config        → configurações gerais (template, pastas)  │
│  • de-para       → mapeamento de campos                     │
│  • input         → metadados do arquivo de origem           │
│  • controle      → log de auditoria (gerado automaticamente)│
└─────────────────────────────────────────────────────────────┘
              ↓
┌─────────────────────────────────────────────────────────────┐
│ code.gs: Núcleo de Processamento                            │
├─────────────────────────────────────────────────────────────┤
│ • Validação de config e templates                           │
│ • Leitura e mapeamento de dados                             │
│ • Construção de records canônicos                           │
│ • Clonagem e população do template Google Docs              │
│ • Geração de PDF e upload para Drive                        │
│ • Registro em aba controle                                  │
│ • Envio por email                                           │
└─────────────────────────────────────────────────────────────┘
              ↑
              │
      ┌───────┴───────┐
      │               │
  ┌───────┐     ┌──────────┐
  │ Menu  │     │ Web App  │
  │       │     │(web.gs)  │
  └───────┘     └──────────┘
```

### Fluxo de Dados

```
Arquivo Bizneo (input)
      ↓
[Validação de Acesso]
      ↓
[Leitura de Dados]
      ↓
[Mapeamento de Campos]  ← config: de-para
      ↓
[Validação de Campos Obrigatórios]
      ↓
[Loop por Linha de Dados]
    ├─ [Construir record canônico]
    ├─ [Gerar número de invoice]
    ├─ [Clonar + popular template Google Docs]
    ├─ [Exportar como PDF]
    ├─ [Salvar em output_folder]
    ├─ [Registrar em controle]
    └─ [Enviar email (opcional)]
      ↓
[Retornar estatísticas: gerados, falhados, ignorados]
```

---

## Instalação e Configuração

### Pré-requisitos

1. Domínio Google Workspace (ou conta Google pessoal para testes)
2. Google Sheets com acesso de edição
3. Google Docs com um template de invoice
4. Google Drive com pastas de entrada e saída

### Passo 1: Preparar a Planilha de Configuração

1. Crie uma planilha no Google Sheets chamada **`configuracao_invoice`**
2. Crie as abas:
   - `config`
   - `de-para`
   - `input`
   - `controle` (será criada automaticamente, mas pode ser criada previamente)

### Passo 2: Instalar Scripts (Apps Script)

1. Abra a planilha `configuracao_invoice`
2. Clique em **Extensões > Apps Script**
3. Cole todo o conteúdo de **code.gs** em um arquivo chamado `Code_v2_modular.gs`
4. Cole todo o conteúdo de **web.gs** em um arquivo chamado `web.gs`
5. Cole o conteúdo de **index.html** em um arquivo HTML chamado `index`
6. Salve o projeto

### Passo 3: Configurar as Abas

#### Aba: `config`

Configure no formato **Campo | Valor**:

```
template_doc_id        | 1a2b3c4d5e6f7g8h9i0j (ID do Google Docs do template)
input_folder_id        | 0x1y2z3a4b5c6d7e8f9g (pasta contendo arquivo Bizneo)
output_folder_id       | 0m9n8o7p6q5r4s3t2u1v (pasta de saída para PDFs)
input_file_id          | 1d2e3f4g5h6i7j8k9l0m (ID da planilha Bizneo, opcional)
input_sheet_name       | Folha de pagamento (nome da aba dentro do arquivo Bizneo)
```

#### Aba: `de-para`

Mapeie os campos do input para campos canônicos. Formato: **Campo Canônico | Campo do Input**

```
provider_name              | Nome do Fornecedor
provider_document_pix      | CNPJ / CPF
provider_email             | Email Fornecedor
service_description        | Descrição do Serviço
total_amount               | Valor Total
competence                 | Competência (ex: 2026-01)
provider_internal_id       | ID Interno (opcional)
```

#### Aba: `input`

Metadados do arquivo de entrada:

```
input_sheet_name       | Folha de pagamento
```

#### Aba: `controle` (auto-criada)

Será preenchida automaticamente com:

| Campo | Descrição |
|-------|-----------|
| `run_id` | Identificador único da execução |
| `attempt` | Número da tentativa (reutilizado se falha) |
| `invoice_number` | Número único do invoice |
| `status` | `Gerado` \| `Erro` \| `Ignorado` \| `Enviado` |
| `error_message` | Mensagem de erro (se houver) |
| `generated_at` | Timestamp da geração |
| `generated_by_email` | Email de quem disparou |
| `trigger_source` | `menu` \| `webapp` \| `trigger` |

### Passo 4: Criar Template no Google Docs

O template deve conter placeholders no formato `{{CAMPO}}` que serão substituídos pelos dados do invoice:

```
Nº INVOICE: {{invoice_number}}
FORNECEDOR: {{provider_name}}
CPF/CNPJ: {{provider_document_pix}}
EMAIL: {{provider_email}}
SERVIÇO: {{service_description}}
VALOR: R$ {{total_amount}}
MÊS: {{competence}}
DATA: {{generated_date}}
```

### Passo 5: Deploy da Web App

1. Em **Apps Script > Deploy > New deployment**
2. Selecione **Web app**
3. **Execute as**: seu email
4. **Who has access**: `Anyone within [seu-dominio]`
5. Copie a URL de execução `/exec`

### Passo 6: Configurar Script Properties (para web.gs)

Em **Apps Script > Project Settings > Script Properties**, adicione:

```
ALLOWED_DOMAIN    | seu-dominio.com
ALLOWED_EMAILS    | email1@example.com, email2@example.com (opcional)
APP_VERSION       | v2.0 (opcional)
```

---

## Fluxo de Processamento

### Fluxo 1: Geração via Menu

```
1. Usuário abre configuracao_invoice
2. Clica em [Invoices > Gerar invoices do input]
3. Sistema valida config, template, mapeamento
4. Processa cada linha do arquivo de input
5. Gera PDFs e registra em controle
6. Exibe alerta com resumo: "Gerados: X, Erros: Y, Ignorados: Z"
```

### Fluxo 2: Geração via Web App

```
1. Usuário acessa URL da Web App
2. Válida acesso: domínio Workspace ou email na allowlist
3. Usuário cola link do Drive (arquivo Bizneo)
4. Clica [Gerar]
5. Sistema valida link, acesso, config
6. Processa arquivo e retorna JSON com estatísticas
7. Interface exibe resumo e links para pasta de saída
```

### Fluxo 3: Envio por Email

```
1. Após geração, clique em [Invoices > Enviar invoices por email]
OU pela Web App: [Enviar]
2. Sistema identifica invoices "Gerado" na aba controle
3. Para cada invoice:
   • Localiza PDF gerado
   • Busca email_fornecedor do registro
   • Envia PDF como anexo
4. Marca registro em controle com status "Enviado"
5. Retorna estatísticas: enviados, falhados, ignorados
```

---

## Estrutura de Dados

### Record Canônico

Internamente, cada linha do input é convertida para um "record canônico":

```javascript
{
  provider_name: "string",              // obrigatório
  provider_document_pix: "string",      // obrigatório
  provider_email: "string",             // obrigatório
  service_description: "string",        // obrigatório
  total_amount: "number | string",      // obrigatório
  competence: "YYYY-MM",                // obrigatório
  provider_internal_id: "string"        // opcional
}
```

### Dados do Template

Ao popular o template, o sistema constrói:

```javascript
{
  invoice_number: "YYYY-MM-SEQ-ATTEMPT",
  generated_date: "DD/MM/YYYY HH:MM",
  provider_name: "...",
  provider_document_pix: "...",
  provider_email: "...",
  service_description: "...",
  total_amount: "...",
  competence: "..."
}
```

### Linha da Aba Controle

```javascript
{
  run_id: "uuid-estilo",
  competence: "2026-01",
  attempt: 1,
  input_file_name: "Folha_Bizneo_Jan2026.xlsx",
  input_file_id: "drive-file-id",
  input_sheet_name: "Folha de pagamento",
  input_row_number: 5,
  invoice_number: "2026-01-00001-1",
  provider_name: "Acme Inc",
  provider_document_pix: "12.345.678/0001-99",
  provider_email: "financeiro@acme.com",
  total_amount: "1500.00",
  pdf_file_name: "2026-01-00001-Acme_Inc.pdf",
  pdf_url: "https://drive.google.com/file/d/...",
  status: "Gerado",
  generated_at: "2026-07-01 14:30:45",
  generated_by_email: "usuario@suaempresa.com",
  trigger_source: "menu",
  error_message: null,
  email_sent: false
}
```

---

## Referência de Componentes

### code.gs

**Definições Globais:**

```javascript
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
```

---

## API e Funções

### Menu Functions (acionadas pelo usuário)

#### `onOpen()`
Inicializa o menu `Invoices` quando a planilha é aberta.

**Itens do menu:**
- Validar configuracao
- Gerar invoices do input
- Enviar invoices por email
- Abrir aba controle

#### `validateInvoiceConfiguration()`
Valida todas as configurações antes de processar.

**Validações:**
- ✅ Arquivo template do Google Docs existe
- ✅ Arquivo de input existe e tem acesso
- ✅ Pasta de saída existe
- ✅ Mapeamento `de-para` cobre todos os campos obrigatórios
- ✅ Cabeçalhos do input existem

**Retorno:** Alerta com resumo de validação.

#### `generateInvoicesFromInputFolder()`
Dispara a geração de invoices via menu com feedback UI.

**Retorno:** Alerta: `"Processo concluído.\nGerados: X\nIgnorados: Y\nErros: Z"`

#### `sendInvoicesByEmail_menu()`
Dispara envio por email de invoices "Gerado" com feedback UI.

### Core Functions (reutilizáveis, sem UI)

#### `generateInvoicesFromInputFolder_core_(options) → Object`

**Núcleo do processamento.** Usado tanto pelo menu quanto pela Web App.

**Parâmetros:**
```javascript
{
  overrideFileId: "drive-file-id" | null,  // arquivo a processar (override)
  triggerSource: "menu" | "webapp" | "trigger",
  userEmail: "user@domain.com"
}
```

**Retorno:**
```javascript
{
  generated: 42,                // PDFs gerados com sucesso
  failed: 3,                    // linhas com erro
  skipped: 2,                   // linhas em branco ignoradas
  runId: "20260701-120000-uuid",
  outputFolderUrl: "https://drive.google.com/drive/folders/...",
  outputFolderName: "Output_Invoices_Jan2026",
  controlSheetUrl: "https://docs.google.com/spreadsheets/d/.../...",
  inputFileName: "Folha_Bizneo.xlsx",
  inputFileId: "1a2b3c4d...",
  generatedByEmail: "usuario@empresa.com",
  errors: [
    { row: 5, message: "Campo obrigatório 'provider_email' não encontrado" },
    { row: 12, message: "Template inválido: não conseguiu clonar documento" }
  ]
}
```

#### `sendInvoicesByEmail_core_(options) → Object`

**Dispara envio de invoices por email.**

**Parâmetros:**
```javascript
{
  triggerSource: "menu" | "webapp",
  userEmail: "user@domain.com"
}
```

**Retorno:**
```javascript
{
  sent: 40,       // emails enviados com sucesso
  failed: 2,      // falhas no envio
  skipped: 1      // sem email registrado
}
```

### Helper Functions (internas)

| Função | Descrição |
|--------|-----------|
| `loadContext_()` | Carrega config, mapeamento e metadados de input |
| `buildCanonicalRecord_(row, headers, mapping)` | Constrói record canônico a partir de linha |
| `validateRequiredCanonical_(canonical)` | Valida campos obrigatórios |
| `createPdfFromTemplate_(template, folder, data)` | Clona template, popula, exporta PDF |
| `appendControlRow_(sheet, data)` | Registra execução na aba controle |
| `nextAttempt_(sheet, canonical, fileId, rowNum)` | Calcula próxima tentativa para invoice |
| `buildInvoiceNumber_(canonical, attempt)` | Gera número de invoice único |
| `findInputSpreadsheet_()` | Localiza arquivo de input no Drive |
| `getInputSheet_()` | Obtém aba de dados do arquivo de input |
| `getHeaderMap_()` | Mapeia cabeçalhos para índices |
| `validateMappingAgainstInput_()` | Valida se mapeamento cobre input |

---

### web.gs

#### `doGet(e) → HtmlOutput`

Serve a interface web quando acessada via GET.

**Validações:**
- ✅ Usuário tem sessão ativa
- ✅ Domínio Workspace coincide ou está na allowlist

**Retorno:** Interface HTML (index.html) renderizada.

#### `doPost(e) → JsonResponse`

Processa requisições POST para geração e envio.

**Payloads suportados:**

**Gerar invoices:**
```javascript
{
  "link": "https://drive.google.com/file/d/1a2b3c.../view"
}
```

**Resposta:**
```javascript
{
  "ok": true,
  "status": "ok" | "partial" | "error",
  "run_id": "20260701-120000-uuid",
  "generated": 42,
  "failed": 3,
  "skipped": 2,
  "output_folder_url": "https://drive.google.com/drive/folders/...",
  "output_folder_name": "Output_Jan2026",
  "control_sheet_url": "https://docs.google.com/spreadsheets/d/.../...",
  "input_file_name": "Folha_Bizneo.xlsx",
  "input_file_id": "1a2b3c4d...",
  "generated_by_email": "usuario@empresa.com",
  "errors": [...]
}
```

**Enviar invoices:**
```javascript
{
  "action": "send"
}
```

**Resposta:**
```javascript
{
  "ok": true,
  "status": "ok",
  "sent": 40,
  "failed": 2,
  "skipped": 1
}
```

#### `enforceAccess_() → string`

Valida acesso ao Web App.

**Regras:**
- Usuário deve estar autenticado
- Email deve estar em domínio `ALLOWED_DOMAIN` OU em `ALLOWED_EMAILS`

**Lança:** `Error` se acesso recusado

**Retorno:** Email do usuário autenticado

---

## Segurança

### Validação de Acesso Web App

```javascript
// Script Properties (obrigatório)
ALLOWED_DOMAIN = "seu-dominio.com"

// Script Properties (opcional)
ALLOWED_EMAILS = "admin@outro-dominio.com, user@company.com"
```

### Validação de URL

O Web App aceita apenas URLs válidas de Google Drive/Docs:
```
✅ https://drive.google.com/file/d/...
✅ https://docs.google.com/spreadsheets/d/...
❌ http://malicioso.com/arquivo
❌ https://exemplo.com/local?redirect=...
```

### Auditoria Completa

Cada ação é registrada na aba `controle`:
- Quem disparou (email)
- Quando (timestamp)
- Via qual meio (menu, web app, trigger)
- Resultado (sucesso, erro, ignorado)
- Links para PDFs gerados

### Deploy Seguro

Sempre configure na Web App:
- **Execute as:** Seu email (não "Anyone")
- **Who has access:** "Anyone within [seu-dominio]" (não "Anyone")

---

## Troubleshooting

### Problema: "Validação falhou: Campo 'provider_email' não encontrado"

**Solução:**
1. Verifique se o cabeçalho exato no arquivo de input existe
2. Na aba `de-para`, confirme o mapeamento:
   ```
   provider_email | Email Fornecedor
   ```
3. Valide com [Invoices > Validar configuracao]

### Problema: "Template inválido ou não acessível"

**Solução:**
1. Confirme que `template_doc_id` na aba `config` é correto
2. Verifique se o arquivo Google Docs ainda existe
3. Confirme permissões: o script deve ter acesso ao documento
4. Teste clonando manualmente: Google Docs > Menu > Make a copy

### Problema: "Pasta de saída não encontrada"

**Solução:**
1. Valide `output_folder_id` na aba `config`
2. Confirme se a pasta ainda existe no Drive
3. Confirme permissões: a pasta deve ser acessível pela conta do Apps Script

### Problema: "Web App retorna 403 Forbidden"

**Solução:**
1. Confirme que você está logado com conta do domínio autorizado
2. Verifique `ALLOWED_DOMAIN` em Script Properties
3. Se usar `ALLOWED_EMAILS`, confirme sua conta está na lista
4. Teste deploy novamente

### Problema: PDFs são gerados mas não são salvos

**Solução:**
1. Confirme acesso à `output_folder_id`
2. Verifique se a pasta não tem restrições de compartilhamento
3. Teste criando um arquivo manualmente na pasta via Drive

### Problema: "Aba controle não foi criada"

**Solução:**
1. Crie manualmente a aba chamada exatamente `controle`
2. Ou execute [Invoices > Gerar invoices do input] uma vez para auto-criar

### Problema: Invoices não são enviados por email

**Solução:**
1. Confirme que `provider_email` está mapeado e preenchido
2. Verifique status na aba `controle`: deve estar como "Gerado"
3. Confirme que o Apps Script tem permissão para enviar emails (MailApp)
4. Teste manualmente: `GmailApp.sendEmail("teste@email.com", "Teste", "Corpo")`

---

## Campos Canônicos

### Obrigatórios

| Campo | Tipo | Exemplo |
|-------|------|---------|
| `provider_name` | string | "Acme Tecnologia LTDA" |
| `provider_document_pix` | string | "12.345.678/0001-99" |
| `provider_email` | string | "financeiro@acme.com" |
| `service_description` | string | "Consultoria em TI - Janeiro 2026" |
| `total_amount` | number/string | "1500.00" ou 1500 |
| `competence` | string (YYYY-MM) | "2026-01" |

### Opcionais

| Campo | Tipo | Exemplo |
|-------|------|---------|
| `provider_internal_id` | string | "VENDOR-00123" |

---

## Versionamento

**Versão:** 2.0  
**Data:** Julho 2026  
**Status:** Produção  

### Alterações v1.0 → v2.0

- Modularização de funções
- Suporte a múltiplas tentativas (attempt) com número de invoice reutilizável
- Web App com validação de domínio
- Auditoria completa em aba controle
- Suporte a envio por email integrado
- Interface HTML modernizada

---

## Contato e Suporte

Para dúvidas, erros ou melhorias, consulte o desenvolvedor ou crie um issue no repositório.

**Última atualização:** 1º de julho de 2026

No `config`, o script espera chaves como:
- `template_doc_id`: ID do documento modelo usado para criar PDFs.
- `input_folder_id`: pasta Drive usada como fallback para localizar o arquivo de input.
- `output_folder_id`: pasta Drive onde os PDFs gerados serão salvos.
- `input_file_id`: ID do arquivo de input.
- `input_sheet_name`: nome da aba dentro do arquivo de input.

### Controle e auditoria

A aba `controle` recebe registros com campos como:
- `run_id`
- `competence`
- `attempt`
- `input_file_name`
- `invoice_number`
- `provider_name`
- `total_amount`
- `pdf_file_name`
- `pdf_url`
- `status`
- `generated_at`
- `generated_by_email`
- `trigger_source`
- `error_message`
- `email_sent`

## `web.gs`

### Funções principais

- `doGet(e)`: serve a tela HTML definida em `index.html`.
- `doPost(e)`: recebe requisições POST com link do arquivo de origem e dispara a geração de invoices.
- `generateInvoiceFromLink(link)`: chamada server-side pela interface HTML para gerar invoices sem usar CORS.
- `sendInvoicesByEmail_web()`: envia os PDFs gerados para os emails dos prestadores cadastrados.

### Validação de acesso

O Web App valida o usuário atual através de:
- `Session.getActiveUser().getEmail()`.
- `ALLOWED_DOMAIN` em propriedades do script.
- `ALLOWED_EMAILS` em propriedades do script (opcional).

O acesso só é permitido se o usuário estiver no domínio configurado ou na lista de emails autorizados.

### Extração de ID do Drive

O script aceita links em formatos como:
- `drive.google.com/file/d/<id>/...`
- `docs.google.com/spreadsheets/d/<id>/...`
- URLs com `?id=<id>`.

## `index.html`

### Funcionalidades da interface

- Campo para colar o link do arquivo de origem (Google Sheets ou Drive).
- Botão `Gerar invoice` para disparar o processamento.
- Botão `Enviar invoices por email` para enviar PDFs já gerados.
- Exibição de resultado com quantidade de invoices geradas, erros e itens ignorados.
- Links para a pasta de saída e a aba de controle.

### Comportamento

- O formulário valida se o link é do Google Drive ou Google Docs.
- Mostra estado de carregamento durante o processamento.
- Exibe mensagens de sucesso e erro.
- Permite enviar invoices já gerados diretamente da interface.

## Implantação

1. Abra a planilha `configuracao_invoice` no Google Sheets.
2. Abra o editor de Apps Script.
3. Cole `code.gs` e `web.gs` no mesmo projeto de Apps Script.
4. Cole `index.html` como arquivo HTML no editor de Apps Script.
5. Configure as propriedades do script:
   - `ALLOWED_DOMAIN` (obrigatório)
   - `ALLOWED_EMAILS` (opcional)
   - `APP_VERSION` (opcional)
6. Publique como Web App:
   - Execute como: `User accessing the web app`
   - Quem tem acesso: `Anyone within <dominio>`

## Uso

- Abra o menu `Invoices` na planilha e use as opções para validar ou gerar invoices.
- No Web App, cole o link do arquivo de origem e clique em `Gerar invoice`.
- Após a geração, abra a aba de controle para verificar registros e erros.
- Use `Enviar invoices por email` para enviar PDFs gerados para os prestadores.

## Observações

- O script trata o arquivo de input como fonte bruta e não remove colunas.
- Apenas os campos mapeados em `de-para` são usados para montar o invoice.
- Erros e tentativas são registrados para cada linha processada.
- O PDF é criado a partir de um template de documento do Google.
