# Plano: modo opt-in ML-KEM-768

Status deste documento: especificação da implementação nesta cópia, com a
evidência de aceite registrada abaixo. Planejar, escrever código ou escrever
um teste não conta como evidência. A sessão de qualidade executou os comandos
na versão final do código; os seis saíram com status 0. Revisão técnica e
revisão de segurança foram sessões separadas. Os pontos bloqueadores que elas
documentaram foram corrigidos antes da revalidação. O commit local desta
feature foi autorizado depois dessa verificação. Não há push, PR, tag nem
release. Não há mudança de versão.

Commit de partida verificado por `git rev-parse` nesta cópia:
`bdf574f9cfee9681daceb498841e9218ce1faf10`. Branch local:
`feat/post-quantum-encryption`.

Autorização humana desta tarefa: modo opt-in, sem dependência criptográfica
nova, migração explícita compatível com adapters já existentes, e controles
de CI em Node 20 e Node 24. O padrão continua `{ mode: "none" }`.

## Conciliação dos três pareceres

Os três pareceres descrevem o mesmo invariante de repouso e divergem no
formato. A especificação fica assim:

| Tema | Decisão | Por que |
|---|---|---|
| Primitiva | Só `node:crypto`. Sem biblioteca nova. | Os três pareceres e a autorização. |
| KEM | ML-KEM-768 (FIPS 203). | Nome estável do parâmetro. Não é o padrão. |
| KDF | HKDF-SHA-256, saída de 32 bytes. O segredo do KEM não é a chave AES. | SP 800-227: o segredo do KEM entra numa KDF. HKDF já existe no Node 20 e no Node 24. |
| Domínio da KDF | Salt fixo e público `outpost/pq/hkdf/v1`. `info` canônico começa com o rótulo `hkdf`. | Domínio separado do AAD. O salt não é segredo. O ciphertext KEM não é o salt: ele já entra no GCM pelo `kemCiphertext` autenticado de forma indireta, porque trocá-lo muda o segredo (rejeição implícita) e a tag. |
| Codificação | Segmentos com prefixo `uint16` big-endian e bytes UTF-8. Sem juntar com `:`. | `keyId` pode conter `:`. O AAD histórico `messageId:column` continua só nos modos AES e RSA. |
| AEAD | AES-256-GCM, IV de 12 bytes, tag de 16. | Igual aos modos atuais. Sem cifra escrita à mão. |
| AAD | Rótulo `aad`, versão `1`, suite, `keyId`, id da mensagem, coluna. | Pedido explícito. Diferente dos bytes do `info` da HKDF. |
| Suite / `alg` | `ml-kem-768-hkdf-sha256-aes-256-gcm` | Hífens, no mesmo estilo de `aes-256-gcm` e `hybrid-rsa-aes-256-gcm`. O nome sem hífen do parecer de segurança não é usado. |
| Versão | Campo JSON `pqVersion: 1` e rótulo `1` dentro do AAD e do `info`. | A versão autenticada não é só o nome do `alg`. Valor diferente de `1` falha fechado. |
| Campo do KEM | `kemCiphertext`. Não reutilizar `wrappedKey`. | `wrappedKey` é o bloco RSA-OAEP. |
| Abertura do modo novo | Estrita. Um `keyId`, uma decapsulação, um GCM. Sem varredura e sem cair na chave ativa. | Parecer de segurança. O abridor ML-KEM não abre `plain`, AES, RSA nem `redacted`. |
| Leitura de legado | Outro objeto, `LegacyAlgorithmOpenEncryptor`, escolhe o leitor pelo `alg`. | “Transição explícita” e “leitores legados selecionados por algoritmo”. Não é fallback do abridor novo. |
| Worker com `mode: "ml-kem-768"` | Abre só a suite nova. | Ativação estrita depois da migração. Quem quiser despachar legado durante a transição passa o leitor por algoritmo no par bring-your-own. |
| AES e RSA | Continuam com uma chave e com as regras atuais de `bound` e de `keyId` ausente. | Não herdar o furo para o modo novo e não fechar o furo histórico nesta tarefa. Ausência de autenticação antiga não é a garantia nova. |
| `plain` | Base64 do UTF-8. Não é confidencial. | A afirmação C0 do parecer técnico está errada. O texto da fixture volta com `Buffer.from(ciphertext, "base64")`. |
| Migração | Caso de uso explícito. Não roda em `send`, `tickSend` nem na leitura. | Os três pareceres. Entra nesta tarefa porque a autorização cobre migração opt-in. |
| Re-selo | Porta independente `OutboxSealMigration`. Quem não a implementa continua enviando. | Adapter de terceiro não quebra. |
| Erros do modo novo | Mensagens fixas, sem texto claro, sem chave, sem `err.message` cru. | Parecer de segurança. |
| Admin | Sem mudança de comportamento. POST de chave secreta continua recusado. `createOutpost` não lê override. | Fora do que liga o modo. |
| `engines` | Permanece `>=18.17.0`. | O modo novo é opt-in. Node 20 não cai para `plain`. |

## Piso de runtime e KeyObject

Referências:

- FIPS 203: https://csrc.nist.gov/pubs/fips/203/final
- SP 800-227: https://csrc.nist.gov/pubs/sp/800/227/final
- Node.js 24 `crypto`: https://nodejs.org/docs/latest-v24.x/api/crypto.html

Na documentação de `crypto` do Node 24, `crypto.encapsulate(key)` e
`crypto.decapsulate(key, ciphertext)` constam como adicionados em
**v24.7.0**. A mesma página lista o tipo assimétrico `ml-kem-768` para
`generateKeyPair` / `generateKeyPairSync` e para `KeyObject.asymmetricKeyType`.
`encapsulate` devolve `{ sharedKey, ciphertext }` e exige chave pública.
`decapsulate` devolve o segredo compartilhado e exige chave privada.

Tamanhos FIPS 203 para ML-KEM-768: chave de encapsulamento 1184 octetos,
chave de decapsulação 2400, ciphertext 1088, segredo compartilhado 32.
Esses 1184 e 2400 ficam dentro do SPKI e do PKCS#8. O código não pede o
octeto cru como único formato.

Formatos aceitos, conferidos pela API documentada de `KeyObject`:

| Papel | Aceite |
|---|---|
| Já parseado | `KeyObject` com `type` `public` ou `private` e `asymmetricKeyType === "ml-kem-768"`. |
| PEM | string SPKI (pública) ou PKCS#8 (privada), via `createPublicKey` / `createPrivateKey`. |
| DER | `Buffer` SPKI ou PKCS#8, ou `{ der, encoding: "spki" \| "pkcs8" }`. |

O construtor do modo não compara `process.version`. Ele exige
`typeof crypto.encapsulate === "function"` e
`typeof crypto.decapsulate === "function"`, e só então valida o
`KeyObject`. Node 20.20.2 não tem essas funções: `createOutpost` lança
antes de inserir linha e não escolhe `none`, AES nem RSA. O piso escrito
para o modo opt-in é Node.js **24.7.0**. `engines` não sobe.

A sessão de qualidade executou Node 20.20.2 e Node 24.23.0. No 24.23.0, com
`OUTPOST_REQUIRE_ML_KEM=1`, a suíte cobre o `asymmetricKeyType`, o round-trip
SPKI/PKCS#8 PEM e DER, o ciphertext de 1088 bytes e o segredo de 32. Se a
tabela “Added in” da página oficial divergir, corrige-se o número escrito; a
checagem em runtime continua sendo a presença das duas funções.

ML-KEM decapsula com rejeição implícita: ciphertext de tamanho certo e
conteúdo errado produz outro segredo, sem erro. A tag do AES-256-GCM é a
autenticação. Sucesso da decapsulação não autentica.

## Envelope

JSONB atual, sem coluna nova e sem migração SQL.

```json
{
  "alg": "ml-kem-768-hkdf-sha256-aes-256-gcm",
  "pqVersion": 1,
  "ciphertext": "<base64 do AES-GCM>",
  "iv": "<base64 de 12 bytes>",
  "tag": "<base64 de 16 bytes>",
  "kemCiphertext": "<base64 de 1088 bytes>",
  "keyId": "<id ativo no selo>",
  "bound": true
}
```

Base64 canônico: decodificar e recodificar tem de bater, e o tamanho
decodificado tem de ser o tamanho acima. Selo sem contexto é recusado.
`bound` ausente ou falso é recusado. `keyId` ausente é recusado. `pqVersion`
diferente de `1` é recusado. Outro `alg` é recusado pelo abridor deste modo.

HKDF-SHA-256:

- IKM: segredo compartilhado de 32 bytes.
- salt: UTF-8 de `outpost/pq/hkdf/v1`.
- info: segmentos `hkdf`, `1`, suite, `keyId`.
- L: 32.

AAD do GCM: segmentos `aad`, `1`, suite, `keyId`, `messageId`, `column`.
Cada segmento é `uint16be(comprimento) || utf8`. O primeiro rótulo impede
que o `info` seja igual ao AAD.

O selo guarda só a chave pública de encapsulamento do `activeKeyId`, numa
propriedade privada. `open()` desse objeto lança
`ml-kem-768 seal encryptor cannot open` e não decapsula. O abridor guarda
só as privadas, por `keyId`. `seal()` lança
`ml-kem-768 open encryptor cannot seal`. Chave privada passada como chave
de encapsulamento é rejeitada e não fica no objeto.

Mensagens fixas:

| Situação | Mensagem |
|---|---|
| Runtime sem `encapsulate`/`decapsulate` | `ml-kem-768 is not available in this runtime` |
| Modo sem chave pública | `ml-kem-768 encapsulation key is required` |
| `activeKeyId` vazio ou só espaços | `ml-kem-768 active key id is required` |
| Material de chave inválido, tipo errado, `keyId` duplicado, `keyId` só com espaços, keyring sem a privada do `activeKeyId`, ou privada ativa que não corresponde à pública | `ml-kem-768 key was rejected` |
| O mesmo objeto traz `mode: "ml-kem-768"` e `sealEncryptor` ou `openEncryptor` | `ml-kem-768 mode cannot include a custom encryptor pair` |
| Falha de selo | `ml-kem-768 seal failed` |
| Falha de abertura, inclusive adulteração | `ml-kem-768 open failed` |
| Selo sem privada | `ml-kem-768 seal encryptor cannot open` |
| Abridor sem selo | `ml-kem-768 open encryptor cannot seal` |
| Repositório sem a porta de migração | `seal migration is not supported by this outbox` |
| `alg` sem leitor na transição | `sealed algorithm has no reader` |
| Leitor de transição não sela | `legacy algorithm opener cannot seal` |

`JSON.parse` do corpo, quando o `alg` é a suite nova, também vira
`ml-kem-768 open failed` antes de `failureReason`. Os modos antigos
continuam a propagar o erro de parse que já propagavam. `lastError` segue
em claro; no modo novo o texto é só a mensagem fixa (ou o prefixo já
existente de retentativas esgotadas mais essa mensagem).

## API

```ts
encryption: {
  mode: "ml-kem-768";
  activeKeyId: string;
  encapsulationKey: MlKem768KeyMaterial;
  decapsulationKeys?: readonly { keyId: string; privateKey: MlKem768KeyMaterial }[];
}
```

Omitir `decapsulationKeys`, ou passar um array vazio, no tier web faz o
abridor ser o selador, no mesmo desenho do RSA. Os dois casos são
seal-only. Se o array tem uma ou mais entradas, ele é keyring de worker:
precisa existir a entrada cujo `keyId` é o `activeKeyId`, e essa privada
tem de ser o par da `encapsulationKey`. Keyring sem essa privada, ou com
outra privada nesse id, é rejeitado e não chega a selar. `activeKeyId` e
cada `keyId` do keyring não podem ser vazios nem só espaços. Rotacionar é
trocar `activeKeyId` e a chave pública ativa, com a privada correspondente
no keyring. A privada antiga permanece no keyring. Ela abre e não sela.
Duas chaves ativas de selo não existem: há um único `activeKeyId`.

`mode: "ml-kem-768"` e o par `{ sealEncryptor, openEncryptor }` são
variantes distintas. O mesmo objeto com os dois é rejeitado. A transição
bring-your-own continua sendo o objeto sem `mode`.

`outpost.migrateSeals({ activeKeyId, legacyOpeners, afterId, batchSize })`
é o único re-selo. `batchSize` padrão 50, teto 100. A página devolve
`lastId`, `done`, `migrated` e `auditFailed`. O chamador repete com
`afterId` até `done`. `activeKeyId` só com espaços é rejeitado.

`legacyOpeners` tem um leitor para `plain`, um para `aes-256-gcm` e um
para `hybrid-rsa-aes-256-gcm`. O caso de uso escolhe pelo `alg` da coluna.
A suite nova abre com o `openEncryptor` do processo, que precisa ser o
abridor estrito. O selo novo tem de sair com a suite, `bound: true` e o
`activeKeyId`; senão a linha não é gravada.

## Migração

Para cada linha da página, em ordem estável de `id`:

1. `sending` é ignorada. `redacted` em qualquer coluna é ignorada. Não se
   interpreta o túmulo como corpo vazio.
2. As duas colunas já na suite, versão 1, `bound: true` e `activeKeyId`
   são candidatas a pulo. Antes de pular, o abridor estrito abre as duas
   com `{ messageId, column }`. As duas aberturas têm de autenticar. Só
   então a linha é `skippedCurrent` e não é regravada. Se uma abertura
   falha, a linha conta `failed` e o JSON anterior permanece. A segunda
   passagem de uma linha autenticada não regrava.
3. Abrir com o leitor daquele `alg`, passando de novo
   `{ messageId, column }`. Envelope antigo sem `bound` abre pela regra
   histórica desse leitor. Isso não autentica o contexto antigo.
4. Selar de novo as duas colunas. Abrir os envelopes novos e comparar o
   texto. Só então `replaceSealsIfUnchanged`.
5. O CAS exige o mesmo `id`, o mesmo `updatedAt` e o mesmo JSON das duas
   colunas. Não escreve HMAC, assunto, metadata, estado, idempotência,
   `lastError` nem tentativas. Conflito deixa a linha como o escritor
   concorrente a deixou.
6. Falha ou exceção antes do CAS deixa o JSON anterior.
7. Auditoria `seal_migrated` só depois do CAS, com `messageId`, `alg` e
   `keyId`. Sem texto, sem ciphertext, sem chave. Falha de auditoria não
   desfaz o selo. A linha continua em `migrated`. A página soma
   `auditFailed` para essa falha. `auditFailed` não inclui falha anterior
   ao CAS.
8. Log da linha: contagem no relatório, `messageId`, `alg`, `keyId`,
   resultado. Sem o texto da fixture.

Não há serviço novo. Não há SQL novo: o JSONB existente absorve
`kemCiphertext` e `pqVersion`.

### Backup e restauração

1. Tirar backup do banco, incluindo a estratégia de WAL ou PITR, antes da
   primeira página. Copiar as chaves fora do banco, à parte.
2. Parar o worker de envio para a página não ver linha `sending` no meio
   do caminho. Carregar no processo de migração as chaves antigas e o
   keyring novo, com a privada ativa já presente.
3. Rodar as páginas até `done`, com `failed === 0`, `conflicts === 0` e
   `skippedSending === 0`. Uma passagem extra tem de migrar zero.
4. Só então o worker de despacho usa o abridor estrito. Antes disso, linha
   `plain`, AES ou RSA falha a abertura e volta a `queued` ou `failed`
   conforme a política de retentativa. Os selos não são reescritos pelo tick.
5. Restaurar o backup anterior devolve os envelopes clássicos. Eles abrem
   com os leitores antigos. Backup ou WAL de antes do CAS daquela linha
   continua com `plain`, AES ou RSA. A migração da linha viva não apaga
   isso. Um backup no meio é misto e a migração pode continuar, porque a
   linha já migrada é pulada.

## O que o modo não torna pós-quântico

Continua em claro: assunto, metadata, `lastError`, estado, timestamps,
provedor, chave de idempotência, HMAC do destinatário. O HMAC continua
correlacionável se a chave HMAC vazar. O provedor recebe o corpo e o
endereço em claro. Tráfego até o provedor e o conteúdo que o provedor
armazena ficam fora. Backup, WAL e réplica anteriores à migração daquela
linha ficam fora. Linha ainda não migrada fica fora. `alg: "plain"` é
Base64, não cifra. Envelope AES sem `bound`, ou com `keyId` apagado,
continua abrindo no leitor antigo e isso não é a garantia do modo novo.

Retenção, idempotência, supressão pelo HMAC e a visão `get`/`list` não
mudam de contrato. A visão segue sem corpo e sem endereço. Webhook novo
segue sem destinatário. O túmulo `{ alg: "redacted", ciphertext: "" }`
substitui o JSON inteiro, inclusive encapsulamento e tag.

## Critérios

Estado: a porta de aceite é a evidência agregada abaixo, na versão final do
código, depois da correção dos bloqueadores das duas revisões. Cada linha da
tabela continua sendo o cenário e o comando previsto. O resultado observado
é o da suíte e do smoke, não uma execução isolada por ID.

| ID | Cenário | Resultado observável | Comando previsto |
|---|---|---|---|
| C0 | `createOutpost` sem `encryption` e com `{ mode: "none" }` | `alg` é `plain`. O ciphertext é Base64 do texto. Decodificar devolve a fixture. Não há promessa de confidencialidade. O tick entrega. | `npm test` no Node 20, mais o teste novo |
| C1 | `symmetric` e `asymmetric` como hoje, web sem `privateKey` | `alg` atual. Sem privada, `open` lança e o tick não entrega. Com privada, entrega. | suíte já existente |
| C2 | Sem `bound`, `plain`, AES com `keyId` apagado | Abrem como em `test/adapters.test.ts`. | suíte já existente |
| C3 | Tarball instalado, ESM e CJS, raiz e `adapters`, Node 20 | Os três modos atuais fecham o round-trip. Importar não exige ML-KEM. Construir `ml-kem-768` lança a mensagem de runtime e não grava `plain`. | `node scripts/pq-install-smoke.mjs` depois do build |
| K0 | Modo novo só pelo nome. Admin. | Default `none`. POST de chave secreta não grava. Override de `encryption.mode` não muda o `createOutpost`. | testes de admin já existentes e o teste de override |
| K1 | Selador só com chave pública | `open()` lança antes de decapsular. O objeto não guarda a privada. | teste do encryptor; Node 24 para KeyObject real |
| K2 | Abridor só com privadas | `seal()` lança. Sem privadas, o abridor do `createOutpost` é o selador. | idem |
| K3 | Dois selos do mesmo texto | Ciphertext, IV e encapsulamento diferem. `alg` é a suite nova. | teste de envelope no Node 20 com KEM injetado no objeto; Node 24 com `crypto.encapsulate` |
| K4 | KDF | A chave AES é a saída de 32 bytes da HKDF nomeada. Usar o segredo cru como chave AES falha o GCM. | teste que recalcula a HKDF |
| K5 | Troca de versão, `alg`, `keyId`, encapsulamento, IV, tag, ciphertext, `messageId` ou coluna | `open` falha com `ml-kem-768 open failed`. `lastError` e auditoria não contêm a fixture nem fragmento de chave. | teste de despacho |
| K6 | Keyring | Selo novo leva o `keyId` ativo. Abrir usa só essa entrada. `keyId` desconhecido não chama a outra chave. Chave retirada abre e não sela. | teste do keyring |
| K7 | `send` + `tickSend` | HMAC antes do `open`. Provedor falso recebe o texto. JSON da linha não contém a fixture. Copiar o corpo para outra linha não entrega essa linha. | teste de fluxo; Node 24 no smoke instalado |
| M0 | Ligar o modo sobre linhas já gravadas | Nenhuma SQL nova. HMAC, idempotência e supressão iguais. O tick não troca `alg`. | teste de repositório e de despacho |
| M1 | Leitor por algoritmo | O leitor novo estrito não abre os três `alg` antigos. O leitor explícito abre cada um com o leitor daquele `alg`, preservando `plain` e AES sem `bound`. Processo só `symmetric` ou `asymmetric` não passa a abrir a suite nova. | testes de leitor |
| M2 | `migrateSeals` | Grava o par só depois do round-trip. Exceção ou conflito deixa o JSON anterior e não perde escrita concorrente. Não mexe no HMAC. `redacted` e `sending` ficam. Linha já no alvo só é pulada depois que os dois selos autenticam. Falha de auditoria depois do CAS incrementa `auditFailed` e também `migrated`, sem desfazer o selo. Retomada por `afterId`. | teste do caso de uso e CAS no PGlite |
| M3 | Falha de `open` no tick | Estado volta a `queued` ou `failed`. Os dois selos permanecem. `lastError` não contém a fixture. | teste de despacho |
| P0 | Retenção de linha terminal na suite nova | Os dois selos ficam `{ alg: "redacted", ciphertext: "" }`. HMAC, assunto e metadata permanecem. | teste de retenção |
| P1 | `get` / lista / webhook | Sem corpo e sem endereço. Webhook novo sem destinatário. | teste de visão; webhook já coberto pela suíte |
| D0 | Docs do mesmo conjunto | `AGENTS.md`, `docs/security.md`, `docs/configuration.md`, `docs/database.md`, `docs/CURRENT_PRODUCT_SURFACE.md`, `CHANGELOG.md`, ADR 0010, TDR §5.4. A citação de webhook que apontava o ADR 0005 para assinatura é corrigida para o TDR §5.2, porque a frase era falsa. O ADR 0005 não é reescrito. | leitura da revisão independente |
| R0 | Node 20 e Node 24 | `engines` não sobe. CI Node 20 valida a suíte e o smoke sem fallback. CI Node 24 define `OUTPOST_REQUIRE_ML_KEM=1` e roda a suíte de verdade, mais o smoke do tarball. | workflows; a sessão de qualidade executa |

O KEM injetado nos testes de Node 20 é um dublê de encapsulamento para a
HKDF e o GCM. Ele não é ML-KEM e não é fallback de `createOutpost`. O
round-trip FIPS usa `crypto.encapsulate` só quando a função existe, e o
job de Node 24 falha se ela não existir. Nenhum teste no Node 20 chama
`generateKeyPair` com `ml-kem-768`.

### Evidência de aceite

Comandos na versão final, cada um com status 0:

| Ambiente | Comando | Observado |
|---|---|---|
| Node 20.20.2 | `npm run validate` | 12 arquivos, 234 passaram, 4 skips esperados no ML-KEM nativo. Cobertura de linhas 94,02%, branches 90,11%. Typecheck, lint e build ok. |
| Node 24.23.0 | `OUTPOST_REQUIRE_ML_KEM=1 npm run validate` | 12 arquivos, 238 passaram, zero skips. Cobertura de linhas 95,55%, branches 90,50%. Typecheck, lint e build ok. |
| Node 20.20.2 e Node 24.23.0 | `node scripts/pq-install-smoke.mjs` | ESM e CJS ok. A flag de ML-KEM nativo vale no Node 24. O mesmo tarball tem 197 arquivos e shasum `b3c2faf99c26388bc00caf69d85516389d78e00c`. |
| Dependências publicáveis | `npm run audit:security` | Zero vulnerabilities. |
| Árvore | `git diff --check` | Limpo. |

Limites desta evidência: PGlite e provedor falso. Sem Resend, sem SMTP, sem
Postgres de produção, sem CI remoto e sem mudança de versão. PGlite cobre o
CAS do Drizzle numa conexão. Sem medir tempo de comparação. Sem vetor de
ataque. `instanceof` entre entradas do pacote pode continuar falso; o
contrato é a mensagem fixa.

## Tarefas e responsáveis nesta cópia

A escrita desta tarefa está dividida em quatro responsáveis. Dois agentes
não editam o mesmo arquivo. A sessão de qualidade e a revisão independente
continuam fora desses quatro.

| Caminho | O que muda | Responsável nesta cópia |
|---|---|---|
| `src/adapters/crypto/ml-kem-encryptor.ts`, `legacy-algorithm-open.ts` | Selo, keyring, leitor por `alg`. Mensagens fixas e abertura estrita. | segurança |
| `src/adapters/crypto/encryptors.ts` | Sem mudança de comportamento. Comentário aponta o outro arquivo. | segurança |
| `src/domain/post-quantum.ts`, `src/domain/message.ts`, `src/domain/audit.ts` | Constantes, campos opcionais do envelope, evento `seal_migrated` | core |
| `src/ports/repositories.ts` | Porta `OutboxSealMigration` | core |
| `src/application/migrate-seals.ts`, `dispatch-message.ts`, `outpost-client.ts` | Migração e parse fixo do corpo PQ | core |
| `src/create-outpost.ts` | Variante `ml-kem-768` | core |
| `src/adapters/drizzle/repositories.ts`, `src/testing/in-memory-repositories.ts` | Página e CAS | core |
| `scripts/pq-install-smoke.mjs`, `.github/workflows/ci.yml`, `package.json` script | Smoke e Node 24. Sem dependência nova. `engines` não sobe. | plataforma |
| Docs listados em D0, `README.md`, `docs/testing.md`, `docs/adr/README.md` | Contrato, exemplos e limites. A suíte registrada acima não é release. | documentação |
| `test/post-quantum.test.ts`, `test/drizzle-repositories.test.ts` | Fluxo, API, repositório. O arquivo sozinho não é evidência; a execução está na tabela de aceite. | qualidade |
| Suíte completa, cobertura, tarball, Node 20 e Node 24 | Evidência registrada na seção de aceite. | qualidade |
| Leitura independente do diff e dos docs | Revisão técnica e revisão de segurança, em sessões separadas. Bloqueadores documentados corrigidos antes da revalidação. | outra sessão, sem papel representado aqui |

Fora de escopo: cifra de ponta a ponta, cifrar assunto, metadata, HMAC ou
`lastError`, trocar o HMAC, ligar cifra por padrão, apagar AES ou RSA,
cliente de KMS, gerar chave na UI, coluna SQL, publicar, subir `engines`,
fazer o override admin configurar o processo, keyring para AES ou RSA.
