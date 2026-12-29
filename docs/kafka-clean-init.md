# WorkSphere local Kafka clean initialization

**Proposal only. Do not execute until the commands, affected resources and loss of the old Kafka identity are approved.** This is an alternative to [cold migration](kafka-storage-migration.md). Never apply both patches. The [clean initialization patch](kafka-clean-init.patch) targets the working Compose file that already contains kafka-init.

## Decision gates

- On 2026-12-26 the old cluster 5L6g3nShT-eMCtK--X86sw had four topics and 12 empty partitions, all ISR full, no groups, committed offsets or transactional IDs. All three /var/lib/kafka/data mounts were empty. Kafka 4.3.1 actually stores the current KRaft metadata and logs in the container layers at /tmp/kafka-logs.
- Identity outbox had 9 completed. Workspace had 16 completed and 5 failed (retry count 1, null nextRetryAt). Only the error descriptions matched Kafka terms. No stored source coordinates in those payloads. Both notification retry tables were empty. Completed events will not automatically replay. A retained retry row could collide with reused topic/partition/offset coordinates even with a new cluster ID.
- No external connections, group registrations, client quotas or matching local scheduled tasks were observed. **Offline clients remain unconfirmed.** Ports 9092, 9094 and 9095 are published on all interfaces. Confirm owners of offline tools and scripts before proceeding, or explicitly accept that uncertainty. If any client requires the existing identity, data or offsets, use the cold migration instead.
- All known active application topics are explicitly created by kafka-init. Producers disable creation. KafkaJS 2.2.4 consumers inherit true, but the broker will reject implicit creation. The legacy retry consumer must remain off. Neither expected notification consumer group appeared, so live consumer compatibility is not proven. Both subscriptions use fromBeginning=false. Keep business traffic idle until both groups have joined and partitions are assigned. If clients cannot be kept idle, defer. No application restart is authorized here.
- Scope is Compose project saasplatform, services kafka-1, kafka-2, kafka-3, plus one-shot kafka-init. Reuse empty saasplatform_kafka1_data, saasplatform_kafka2_data, saasplatform_kafka3_data. Do not delete volumes. No PostgreSQL, Redis, app, network or unrelated container reset. A unique test topic and consumer group will remain. Never use compose down or prune.

## 1. Read-only preflight

From the repository root in Windows PowerShell, run each block separately. Stop on any discrepancy. Confirm the current project, expected image digest, zero traffic and no external dependencies. The fresh cluster uses the existing root KAFKA_CLUSTER_ID value xvqftecRSTKO3dDTxjENaw, different from the old image default. Do not change it after initialization.

~~~powershell
$ErrorActionPreference = 'Stop'
function Invoke-KafkaDocker {
  & docker @args
  if ($LASTEXITCODE -ne 0) { throw "Docker failed: $args" }
}
function Invoke-KafkaTool($tool) {
  Invoke-KafkaDocker exec worksphere-kafka-1 "/opt/kafka/bin/kafka-$tool.sh" --bootstrap-server kafka-1:9092 @args
}
$brokers = @('kafka-1','kafka-2','kafka-3')
$pin = 'apache/kafka@sha256:77e3df9054047a88b520d0cc46e16696d3b22022e1d580aeccd2632df6532837'
$target = 'xvqftecRSTKO3dDTxjENaw'
Invoke-KafkaDocker image inspect $pin --format '{{.Id}}'
Invoke-KafkaDocker compose -p saasplatform ps
foreach ($i in 1..3) {
  $node = "worksphere-kafka-$i"
  $info = (Invoke-KafkaDocker inspect $node | ConvertFrom-Json)[0]
  $mount = $info.Mounts | Where-Object Destination -eq '/var/lib/kafka/data'
  if ($mount.Name -ne "saasplatform_kafka${i}_data" -or !$mount.RW) { throw 'Unexpected mount' }
  if (Invoke-KafkaDocker exec $node ls -A /var/lib/kafka/data) { throw 'Destination contains data' }
  Invoke-KafkaDocker exec $node test -w /var/lib/kafka/data
}
Invoke-KafkaTool metadata-quorum describe --status
Invoke-KafkaTool topics --describe
Invoke-KafkaTool get-offsets --time earliest
Invoke-KafkaTool get-offsets --time latest
Invoke-KafkaTool groups --list
Invoke-KafkaTool consumer-groups --describe --all-groups
Invoke-KafkaTool transactions list
foreach ($db in 'identity_db','workspace_db') {
  Invoke-KafkaDocker exec -e PGOPTIONS=-cdefault_transaction_read_only=on worksphere-postgres psql -X -U postgres -d $db -Atc "select status,count(*),count(*) filter(where to_jsonb(t)->>'nextRetryAt' is not null) from outbox_events t group by status"
}
Invoke-KafkaDocker exec -e PGOPTIONS=-cdefault_transaction_read_only=on worksphere-postgres psql -X -U postgres -d notification_db -Atc 'select count(*) from notification_retry_jobs'
~~~

Require the original four topics only, all start/end offsets zero, no groups or transactions, no pending/processing/scheduled outbox items and zero retry rows. Repeat immediately before stopping. Abort on state changes. Do not clear application data to satisfy these checks.

## 2. Approved cutover only

The first block changes the local Compose file. Validate before stopping anything. No environment file edit is needed.

~~~powershell
git apply --check docs/kafka-clean-init.patch
if ($LASTEXITCODE) { throw 'Patch mismatch' }
git apply docs/kafka-clean-init.patch
if ($LASTEXITCODE) { throw 'Patch failed' }
$cfg = Invoke-KafkaDocker compose -p saasplatform config --format json | ConvertFrom-Json
if ($cfg.services.'kafka-init'.image -ne $pin) { throw 'Wrong initializer image' }
foreach ($i in 1..3) {
  $svc = $cfg.services."kafka-$i"
  $e = $svc.environment
  $v = $svc.volumes | Where-Object target -eq '/var/lib/kafka/data'
  if ($svc.image -ne $pin -or $e.CLUSTER_ID -cne $target -or $e.KAFKA_NODE_ID -ne "$i" -or $e.KAFKA_LOG_DIRS -ne $v.target -or $e.KAFKA_METADATA_LOG_DIR -ne $v.target -or $e.KAFKA_AUTO_CREATE_TOPICS_ENABLE -cne 'false' -or $cfg.volumes.($v.source).name -ne "saasplatform_kafka${i}_data") { throw 'Unexpected broker config' }
}
~~~

The first force-recreate discards all three old writable layers, including KRaft state, topic IDs and any late writes. There is no automatic rollback after this point. If the original containers are still intact, abort by reversing just the patch with `git apply -R docs/kafka-clean-init.patch` and starting the original containers with `docker start worksphere-kafka-1 worksphere-kafka-2 worksphere-kafka-3`. After replacement, preserve the volumes and inspect logs on any failure. Do not revert paths, format or delete anything.

~~~powershell
Invoke-KafkaDocker compose -p saasplatform stop -t 180 @brokers
Invoke-KafkaDocker compose -p saasplatform up -d --no-deps --pull never --force-recreate --wait --wait-timeout 240 @brokers
Invoke-KafkaDocker compose -p saasplatform run --rm --no-deps --pull never kafka-init
~~~

## 3. Validate and seed an isolated probe

~~~powershell
function Show-KafkaHealth {
  Invoke-KafkaTool metadata-quorum describe --status
  Invoke-KafkaTool topics --describe --exclude-internal
  Invoke-KafkaTool topics --describe --under-replicated-partitions
  Invoke-KafkaTool topics --describe --unavailable-partitions
  Invoke-KafkaTool configs --entity-type brokers --describe --all | Select-String '^\s+(log.dirs|metadata.log.dir|auto.create.topics.enable)='
  foreach ($i in 1..3) {
    Invoke-KafkaDocker exec "worksphere-kafka-$i" cat /var/lib/kafka/data/meta.properties
    Invoke-KafkaDocker exec "worksphere-kafka-$i" test -d /var/lib/kafka/data/__cluster_metadata-0
  }
}
Show-KafkaHealth
~~~

Require the new cluster ID, voters 1–3, zero quorum lag, all three log and metadata paths on the volumes and auto-creation false. Confirm identity.events, workspace.events and their .notification.dlq topics each have 3 partitions, RF 3, min ISR 2 and three in-sync replicas per partition. Record new topic and directory IDs. No legacy retry topics. Keep kafka-init out of the recreation test so it cannot mask data loss.

~~~powershell
$probe = 'worksphere-storage-' + [guid]::NewGuid().ToString('N')
$group = "$probe-reader"
$marker = "check-$probe"
Invoke-KafkaTool topics --create --topic $probe --partitions 1 --replication-factor 3 --config min.insync.replicas=2
$marker | docker exec -i worksphere-kafka-1 /opt/kafka/bin/kafka-console-producer.sh --bootstrap-server kafka-1:9092 --topic $probe --sync --request-required-acks -1
if ($LASTEXITCODE) { throw 'Probe send failed' }
$value = Invoke-KafkaTool console-consumer --topic $probe --group $group --from-beginning --max-messages 1 --timeout-ms 60000 --command-property enable.auto.commit=true --command-property auto.commit.interval.ms=1000
if ($value -cne $marker) { throw 'Probe mismatch' }
function Test-KafkaStorage {
  $rows = Invoke-KafkaTool consumer-groups --describe --group $group
  $rows
  if (!($rows -match "$group\s+$probe\s+0\s+1\s+1\s+0\s")) { throw 'Expected committed offset 1, end 1 and lag 0' }
  $record = Invoke-KafkaTool console-consumer --topic $probe --partition 0 --offset 0 --max-messages 1 --timeout-ms 30000 --command-property enable.auto.commit=false
  if ($record -cne $marker) { throw 'Record at offset zero changed' }
}
Test-KafkaStorage
Show-KafkaHealth
~~~

Do not continue until the group has committed 1, the marker matches and all replicas including __consumer_offsets are in sync. Save the output before recreation.

## 4. Recreate only brokers and prove persistence

After approval for this second interruption, recreate all three together to rule out recovery from a surviving in-memory broker. Do not republish the marker or start the initializer.

~~~powershell
Invoke-KafkaDocker compose -p saasplatform stop -t 180 @brokers
Invoke-KafkaDocker compose -p saasplatform up -d --no-deps --pull never --force-recreate --wait --wait-timeout 240 @brokers
Show-KafkaHealth
Test-KafkaStorage
Invoke-KafkaTool consumer-groups --list
~~~

Allow time for leader elections and ISR convergence. Require unchanged new cluster ID, node/directory IDs, topic IDs, the exact record at offset 0, committed offset 1, end offset 1, lag 0, full ISR and no unavailable partitions. Verify notification-identity-service and notification-workspace-service join and receive assignments before resuming application traffic. If they do not, diagnose separately. Never reset offsets or delete the probe as part of this plan.
