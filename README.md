# Automação de Invoice

Este projeto contém um sistema de geração de invoices em PDF usando Google Apps Script e uma interface Web.

## Visão geral

O sistema processa uma planilha de origem e gera invoices em PDF a partir de um modelo do Google Docs. A execução é registrada em uma aba de controle dentro da planilha de configuração.

O projeto inclui:
- `code.gs`: lógica principal de validação, mapeamento, geração de PDFs e registro de controle.
- `web.gs`: camada Web App que expõe interface HTML, valida acesso e dispara a geração de invoices.
- `index.html`: interface visual para o usuário inserir o link de origem e executar a geração e envio de invoices.

## Arquitetura e fluxo

1. O usuário abre a planilha `configuracao_invoice` no Google Sheets.
2. No menu `Invoices`, ele pode validar a configuração, gerar invoices do arquivo de input e abrir a aba de controle.
3. A geração de invoices lê a planilha de input definida na aba `config` e aplica o mapeamento de campos definido em `de-para`.
4. Os dados mapeados são usados para preencher um modelo do Google Docs e gerar um PDF.
5. O PDF gerado é salvo na pasta de saída indicada em `config`.
6. Cada execução registra linhas na aba `controle` com status, links, erros e informações de auditoria.

## `code.gs`

### Funções principais

- `onOpen()`: adiciona o menu `Invoices` ao Google Sheets.
- `validateInvoiceConfiguration()`: valida as configurações da planilha, o template, o arquivo de input e o mapeamento.
- `generateInvoicesFromInputFolder()`: aceita disparo do menu e executa a geração de invoices usando o fluxo principal.
- `generateInvoicesFromInputFolder_core_(options)`: núcleo do processamento, usado tanto pelo menu quanto pela interface web.

### Regras de processamento

- A planilha de configuração deve conter abas:
  - `config`: configurações gerais em formato `Campo | Valor`.
  - `de-para`: mapeamento entre nomes canônicos dos campos do invoice e os cabeçalhos do arquivo de input.
  - `input`: configurações específicas do arquivo de input usado no processamento atual.
  - `controle`: aba criada automaticamente para registro do processamento.
- A entrada é tratada como insumo bruto: nenhuma coluna é excluída do input original.
- Apenas campos definidos no mapeamento `de-para` entram na geração do invoice.
- Campos canônicos obrigatórios incluem:
  - `provider_name`
  - `provider_document_pix`
  - `provider_email`
  - `service_description`
  - `total_amount`
  - `competence`

### Configurações esperadas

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
