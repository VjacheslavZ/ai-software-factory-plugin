# AI Software Factory

Плагин Claude Code, который проводит любую задачу по одному конвейеру:

```
идея → spec ──(человек утверждает)──► plan ──(человек утверждает)──► build → verify → review → draft PR ──(человек мёржит)
                                                                       ▲        │
                                                                       └─ красные проверки (до N попыток)
```

Фабрика переиспользуемая: ставится в любой репозиторий, а стек подключается адаптером. Сейчас есть адаптеры для **Next.js/TypeScript** и **Terraform/AWS**.

## Установка

```bash
# из git-репозитория или локального пути
/plugin marketplace add <git-url-или-путь-к-этой-папке>
/plugin install factory@ai-software-factory

# или для разработки самой фабрики, без установки
claude --plugin-dir /path/to/ai_software_factory
```

Нужны Node.js ≥ 18 и git. Для открытия PR нужен `gh` с выполненным `gh auth login`, без него ship делает dry run. Для Terraform нужен `terraform` ≥ 1.7, а `tflint` и `trivy` подхватываются, если установлены.

## Использование

```text
/factory:init                       # один раз на репозиторий: стек, проверки, baseline
/factory:run "добавить GET /api/health с uptime"
/factory:status                     # где задача и что дальше
```

`/factory:run` идёт по стадиям и останавливается только на решениях человека:

| Стадия | Кто работает | Что получается | Решение человека |
|---|---|---|---|
| `spec` | агент `spec-writer` | `spec.md` с критериями приёмки AC-n | **утвердить / вернуть / отложить** |
| `plan` | агент `architect` | `plan.md`: задачи, файлы, тесты, риски | **утвердить / вернуть / отложить** |
| `build` | `implementer` + `test-engineer` | коммиты в ветке `factory/<slug>` | – |
| `verify` | скрипт `factory-gate.mjs` | `gate-report.json` | – (красные проверки возвращают задачу в build) |
| `review` | `code-` / `security-` / `infra-reviewer` параллельно | `review.md` с вердиктом | только если блокеры не исправились |
| `ship` | – | push ветки и draft PR | **подтвердить push**, потом **мёрж** |

Каждую стадию можно запустить отдельно: `/factory:spec`, `/factory:plan`, `/factory:build`, `/factory:verify`, `/factory:review`, `/factory:ship`. После паузы `/factory:run` продолжает с того места, где задача остановилась.

## Что появляется в вашем репозитории

```
.factory/
├── config.json            # стеки и команды проверок (создаёт /factory:init)
├── .gitignore             # current, gate-report.json
├── current                # активная задача
└── work/<slug>/
    ├── state.json         # стадии, утверждения, попытки, история
    ├── spec.md  plan.md  review.md  pr-body.md
    └── gate-report.json
```

`spec.md`, `plan.md` и `review.md` коммитятся в ветку задачи и остаются в истории как обоснование изменения.

### `.factory/config.json`

```json
{
  "stacks": ["nextjs", "terraform"],
  "gates": {
    "typecheck": "npm run typecheck",
    "test": "npm test",
    "build": "npm run build",
    "tf-fmt": "terraform fmt -check -recursive -diff",
    "tflint": { "run": "tflint --recursive", "requires": "tflint", "optional": true }
  },
  "verify": { "maxBuildAttempts": 3, "gateTimeoutSec": 900 },
  "review": { "maxFixIterations": 2 },
  "ship":   { "baseBranch": "main", "remote": "origin", "draftPR": true, "confirmBeforePush": true }
}
```

Gate задаётся строкой или объектом `{ run, requires, optional, timeoutSec, cwd }`. Проверки выполняются по порядку. Если не установлен бинарник из `requires`, обязательная проверка падает, а опциональная пропускается. Падение опциональной проверки идёт в отчёт как предупреждение, а не как ошибка.

## Как это устроено

- **Правила держит код, а не промпты.** Все переходы идут через `scripts/factory-state.mjs`. Он не даст начать plan, пока spec не утверждён, начать build без двух утверждений, закрыть verify по устаревшему или частичному отчёту, закрыть review без свежего прогона проверок и `Verdict: PASS`. Перезапуск стадии сбрасывает все последующие, включая утверждения.
- **Проверки детерминированы.** `scripts/factory-gate.mjs` запускает команды из конфига и пишет отчёт. Модель не решает, зелёные ли тесты.
- **Guard.** Hook `PreToolUse` (`scripts/factory-guard.mjs`) запрещает `terraform apply/destroy/import/state rm`, удаляющие команды `aws`, force-push, push в `main/master` и `gh pr merge`. Ещё он запрещает `terraform test`, если какой-то `*.tftest.hcl` может сделать настоящий `apply` (нет `mock_provider` и не у всех `run` стоит `command = plan`). Gate-скрипт проверяет то же самое. Guard страхует от ошибок, но не является границей безопасности. Такие команды человек запускает сам, например через префикс `!` в промпте. Отключить guard: `FACTORY_GUARD=off`.
- **Минимальные права.** Architect и ревьюеры ничего не меняют в коде. Implementer коммитит только в ветку задачи и никогда не пушит.
- **SessionStart.** Если в репозитории есть незаконченная задача, новая сессия получает о ней контекст.

## Добавить новый стек

1. Создайте `skills/stack-<name>/SKILL.md`: конвенции, как писать тесты, анти-паттерны для ревьюеров (образец: `skills/stack-terraform`).
2. Научите `scripts/factory-init.mjs` определять стек и предлагать проверки (функция `detect<Name>`).
3. Агенты подхватят адаптер сами: они читают `config.stacks` и вызывают `factory:stack-<name>`.

## Разработка

```bash
npm test                         # юнит-тесты скриптов (node:test, без зависимостей)
claude plugin validate .         # структура плагина
claude plugin eval . --scaffold --no-publish     # поведенческие eval-кейсы (тратит токены)
```

`examples/nextjs-sample` и `examples/terraform-sample` служат песочницами для сквозной проверки. Как ими пользоваться, написано в README каждого примера.

## Структура

```
.claude-plugin/   plugin.json, marketplace.json
skills/           init, spec, plan, build, verify, review, ship, run, status, stack-nextjs, stack-terraform
agents/           spec-writer, architect, implementer, test-engineer, code-reviewer, security-reviewer, infra-reviewer
hooks/            hooks.json (guard + SessionStart)
scripts/          factory-state, factory-gate, factory-guard, factory-init, lib
templates/        spec.md, plan.md, review.md, pr-body.md
evals/            сценарии claude plugin eval
examples/         nextjs-sample, terraform-sample
test/             юнит-тесты скриптов
```
