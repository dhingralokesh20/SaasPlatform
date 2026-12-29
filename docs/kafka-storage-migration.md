# WorkSphere Kafka storage migration proposal

No cutover has been performed. These PowerShell commands are for a separately approved maintenance window. Run from the repository root in one session. Stop at any unexpected output or nonzero exit. Do not run a general Compose up/down, pull, prune, storage format, volume removal or offset reset. Do not start two copies of a node. Keep application traffic frozen until verification ends.

## Audit on December 26, 2026

Apache Kafka 4.3.1, Compose project saasplatform, image apache/kafka:latest at sha256:77e3df9054047a88b520d0cc46e16696d3b22022e1d580aeccd2632df6532837. All three nodes are combined brokers/controllers with static voters 1, 2, 3 on port 9093. Controller 1 led at epoch 10 with zero follower lag. The high watermark was 4042 at observation and will advance.

The image's /etc/kafka/docker/launch uses CLUSTER_ID. Its default matches the quorum and all three meta.properties files, 5L6g3nShT-eMCtK--X86sw. The current KAFKA_CLUSTER_ID value xvqftecRSTKO3dDTxjENaw became a server property and does not identify this cluster. Never format storage with it. Recheck live IDs before using this plan.

Effective log.dirs and metadata.log.dir are unset. log.dir defaults to /tmp/kafka-logs. All nodes have __cluster_metadata-0, bootstrap.checkpoint, meta.properties, partition directories and checkpoints there. The existing empty volumes at /var/lib/kafka/data are writable by appuser 1000:1000 (mount root 1000:0 mode 0775). The patch explicitly co-locates both stores, preserving the single-directory layout.

| Node | Existing named volume | Directory ID from meta.properties |
|---|---|---|
| 1 | saasplatform_kafka1_data | XK7QrYWGTjEgS-HdaWJKQg |
| 2 | saasplatform_kafka2_data | fOk1JVWRjxDMLl9YjhoAlQ |
| 3 | saasplatform_kafka3_data | M_LY5P8x4tcPs__I05q1pg |

| Topic | Topic ID |
|---|---|
| identity.events | LXxlIHZZRuy7arzOzi6oMg |
| workspace.events | _0mHNTZmRuesrHGRwkiyrg |
| identity.events.notification.dlq | GLbFsEqSSi2gl4ePmiGfGg |
| workspace.events.notification.dlq | kDz5di4HTSSnQvDMYFBG-g |

All four topics had three partitions, RF 3, minimum ISR 2 and all replicas in sync. Earliest and latest offsets were 0 on each partition. No groups, committed offsets or __consumer_offsets topic were listed. Recheck immediately before shutdown. The probe will introduce a topic, a group and internal offsets storage. Retain them until separately approved for cleanup.

## 1. Preflight and baseline

Use a protected local backup directory outside the repository, shared with Docker Desktop. Budget for full logical files, including sparse index files. Preserve an independent copy off-host before removing any original container. Review the current working tree and preserve its uncommitted Compose changes including kafka-init. Confirm no Compose overrides or competing project runs. Capture which applications were running, stop external writes and pause other clients. The sample assumes all three application services were running.

~~~powershell
$ErrorActionPreference = 'Stop'
function Invoke-CheckedDocker {
  & docker @args
  if ($LASTEXITCODE -ne 0) { throw "Docker command failed: $args" }
}
$backup = (New-Item -ItemType Directory -Path (Join-Path $HOME ("worksphere-kafka-" + [guid]::NewGuid()))).FullName
$cluster = '5L6g3nShT-eMCtK--X86sw'
$ids = @('', 'XK7QrYWGTjEgS-HdaWJKQg', 'fOk1JVWRjxDMLl9YjhoAlQ', 'M_LY5P8x4tcPs__I05q1pg')
$image = 'sha256:77e3df9054047a88b520d0cc46e16696d3b22022e1d580aeccd2632df6532837'
$brokers = @('kafka-1','kafka-2','kafka-3')
$apps = @('identity-service','workspace-service','notification-service')
Copy-Item docker-compose.yml "$backup/original.yml"
Invoke-CheckedDocker compose ps | Tee-Object "$backup/services.txt"
if ((Invoke-CheckedDocker image inspect apache/kafka:latest --format '{{.Id}}') -ne $image) { throw 'Image tag changed' }
foreach ($i in 1..3) {
  $node = "worksphere-kafka-$i"
  $info = (Invoke-CheckedDocker inspect $node | ConvertFrom-Json)[0]
  $volume = $info.Mounts | Where-Object Destination -eq '/var/lib/kafka/data'
  if ($info.Image -ne $image -or $volume.Name -ne "saasplatform_kafka${i}_data" -or !$volume.RW) { throw 'Unexpected image or mount' }
  $meta = Invoke-CheckedDocker exec $node cat /tmp/kafka-logs/meta.properties
  if ($meta -cnotcontains "cluster.id=$cluster" -or $meta -cnotcontains "node.id=$i" -or $meta -cnotcontains "directory.id=$($ids[$i])") { throw 'Identity changed' }
  $meta | Set-Content "$backup/node-$i.txt"
  if (Invoke-CheckedDocker exec $node ls -A /var/lib/kafka/data) { throw 'Nonempty destination' }
  Invoke-CheckedDocker exec $node test -w /var/lib/kafka/data
}
function Get-KafkaSnapshot($label) {
  $commands = @(
    'metadata-quorum describe --status','metadata-quorum describe --replication',
    'topics --describe','topics --describe --under-replicated-partitions',
    'topics --describe --unavailable-partitions','get-offsets --time earliest',
    'get-offsets --time latest','consumer-groups --list','consumer-groups --describe --all-groups',
    'log-dirs --describe'
  )
  foreach ($line in $commands) {
    $tool, $options = $line.Split(' ')
    Invoke-CheckedDocker exec worksphere-kafka-1 "/opt/kafka/bin/kafka-$tool.sh" --bootstrap-server kafka-1:9092 @options |
      Tee-Object -FilePath "$backup/$label.txt" -Append
  }
}
Get-KafkaSnapshot audit
Invoke-CheckedDocker compose stop -t 120 @apps
~~~

Confirm a healthy quorum, all expected topic IDs and full ISR. Verify application traffic has stopped. If a different cluster or directory is present, stop and re-audit.

## 2. Seed a persistence probe before copying

Only with approval, create a unique single-partition topic. Do not inject synthetic events into the business topics. The consumer reads one record with a dedicated group and commits its next offset on close. Do not proceed unless the group description actually shows CURRENT-OFFSET 1 and lag 0.

~~~powershell
$probe = 'storage-probe-' + [guid]::NewGuid().ToString('N')
$group = "$probe-reader"
$marker = "worksphere-$probe"
$probe | Set-Content "$backup/probe.txt"
$bin = '/opt/kafka/bin'
$server = 'kafka-1:9092'
Invoke-CheckedDocker exec worksphere-kafka-1 "$bin/kafka-topics.sh" --bootstrap-server $server --create --topic $probe --partitions 1 --replication-factor 3 --config min.insync.replicas=2
$marker | docker exec -i worksphere-kafka-1 "$bin/kafka-console-producer.sh" --bootstrap-server $server --topic $probe --sync --request-required-acks -1
if ($LASTEXITCODE) { throw 'Probe send failed' }
$read = Invoke-CheckedDocker exec worksphere-kafka-1 "$bin/kafka-console-consumer.sh" --bootstrap-server $server --topic $probe --group $group --from-beginning --max-messages 1 --timeout-ms 60000 --command-property enable.auto.commit=true --command-property auto.commit.interval.ms=1000
if ($read -cne $marker) { throw 'Marker differs' }
function Test-KafkaProbe {
  $offsets = Invoke-CheckedDocker exec worksphere-kafka-1 "$bin/kafka-consumer-groups.sh" --bootstrap-server $server --describe --group $group
  $offsets
  if (!($offsets -match "$group\s+$probe\s+0\s+1\s+1\s+0\s")) { throw 'Expected committed offset 1 and lag 0' }
  $value = Invoke-CheckedDocker exec worksphere-kafka-1 "$bin/kafka-console-consumer.sh" --bootstrap-server $server --topic $probe --partition 0 --offset 0 --max-messages 1 --timeout-ms 30000 --command-property enable.auto.commit=false
  if ($value -cne $marker) { throw 'Probe record missing or changed' }
}
Test-KafkaProbe
Get-KafkaSnapshot before
~~~

Wait for full replication of the probe and __consumer_offsets. Require zero quorum lag and record the latest metadata high watermark. The snapshot named before is the comparison baseline.

## 3. Cold backup and verified volume copy

An outage avoids copying live KRaft files. Stop all three together. Inspect shutdown logs and exit codes. If killed, timed out or unclean, stop here and investigate. Never use compose down. Keep stopped containers until every copy is verified. Node streams binary tar data directly to disk to avoid Windows PowerShell text conversion.

~~~powershell
Invoke-CheckedDocker compose stop -t 180 @brokers
foreach ($i in 1..3) {
  $node = "worksphere-kafka-$i"
  Invoke-CheckedDocker logs --tail 20 $node
  if ((Invoke-CheckedDocker inspect --format '{{.State.Status}} {{.State.ExitCode}}' $node) -ne 'exited 0') { throw 'Review shutdown before proceeding' }
  node -e "const fs=require('fs'),cp=require('child_process');const fd=fs.openSync(process.argv[2],'wx');cp.execFileSync('docker',['cp',process.argv[1],'-'],{stdio:['ignore',fd,'inherit']});fs.closeSync(fd)" "${node}:/tmp/kafka-logs" "$backup/broker-$i.tar"
  if ($LASTEXITCODE) { throw 'Archive failed' }
}
Get-ChildItem "$backup/broker-*.tar" | Get-FileHash -Algorithm SHA256 | Export-Csv "$backup/hashes.csv" -NoTypeInformation
~~~

Copy the backup and checksums to independent protected storage. Keep each archive matched to its own node. The helper overrides the image entrypoint, has no network and runs as the Kafka user. It unpacks into temporary space and compares every file after copying. It refuses a nonempty target.

~~~powershell
function Restore-KafkaArchive([int]$i, [string]$volume) {
  $archive = "$backup/broker-$i.tar"
  $hash = Import-Csv "$backup/hashes.csv" | Where-Object Path -eq $archive
  if ((Get-FileHash $archive).Hash -ne $hash.Hash) { throw 'Archive hash mismatch' }
  Invoke-CheckedDocker volume inspect $volume | Out-Null
  $copy = 'set -eu; cd /tmp; tar -xf /input/broker-$N.tar; cd kafka-logs; test -d __cluster_metadata-0; test -f bootstrap.checkpoint; grep -Fx cluster.id=$CID meta.properties; grep -Fx node.id=$N meta.properties; grep -Fx directory.id=$DID meta.properties; dest=/var/lib/kafka/data; test -w $dest; test -z "$(ls -A $dest)"; cp -a ./. $dest/; diff -r . $dest; test -w $dest/meta.properties; # end'
  $copy | docker run --rm -i --network none --user 1000:1000 --entrypoint /bin/sh --mount "type=bind,source=$backup,target=/input,readonly" --mount "type=volume,source=$volume,target=/var/lib/kafka/data" -e "N=$i" -e "CID=$cluster" -e "DID=$($ids[$i])" $image -s
  if ($LASTEXITCODE) { throw "Copy or verification failed for $i" }
}
foreach ($i in 1..3) { Restore-KafkaArchive $i "saasplatform_kafka${i}_data" }
~~~

## 4. Cutover and recreation test

Only after approval, successful copies and independent backups, apply the patch. Save the original KAFKA_CLUSTER_ID setting securely and **persist** KAFKA_CLUSTER_ID=5L6g3nShT-eMCtK--X86sw in the root deployment environment before future starts. Clear any conflicting shell or CI override. The variable is mapped to the image's CLUSTER_ID by the patch. Never reuse this ID for unrelated new clusters.

~~~powershell
$env:KAFKA_CLUSTER_ID = $cluster
git apply --check docs/kafka-storage.patch
if ($LASTEXITCODE) { throw 'Patch mismatch' }
git apply docs/kafka-storage.patch
if ($LASTEXITCODE) { throw 'Patch failed' }
Invoke-CheckedDocker compose config --quiet
$cfg = Invoke-CheckedDocker compose config --format json | ConvertFrom-Json
foreach ($i in 1..3) {
  $svc = $cfg.services."kafka-$i"
  $mount = $svc.volumes | Where-Object target -eq '/var/lib/kafka/data'
  if ($svc.environment.CLUSTER_ID -cne $cluster -or $svc.environment.KAFKA_NODE_ID -ne "$i" -or $svc.environment.KAFKA_LOG_DIRS -ne $mount.target -or $svc.environment.KAFKA_METADATA_LOG_DIR -ne $mount.target -or $cfg.volumes.($mount.source).name -ne "saasplatform_kafka${i}_data") { throw 'Unexpected resolved config' }
}
Invoke-CheckedDocker compose up -d --no-deps --pull never --force-recreate --wait --wait-timeout 240 @brokers
Get-KafkaSnapshot migrated
Test-KafkaProbe
~~~

Before running kafka-init, compare snapshots. Require the same cluster ID, voters, node and directory IDs (check /var/lib/kafka/data/meta.properties on each node), topic IDs, assignment sets, partition counts, RF, minimum ISR, earliest/latest application offsets and group commits. Verify all log dirs resolve to /var/lib/kafka/data and each __cluster_metadata-0 is there. Require no unavailable or under-replicated partitions, three ISR per application partition, quorum lag zero and no high-watermark regression. Leaders, epochs, internal log positions and snapshot filenames may change. Stop on mismatch. Never let initialization mask missing topics.

With separate recreation approval, exercise a second recreation one broker at a time. Run the following for node 1, then 2, then 3, manually checking the full health gates between each. Do not proceed to another node while a replica is catching up.

~~~powershell
$i = 1
Invoke-CheckedDocker compose up -d --no-deps --pull never --force-recreate --wait --wait-timeout 240 "kafka-$i"
Get-KafkaSnapshot "recreated-$i"
Test-KafkaProbe
~~~

After all checks pass, run the existing initializer and restore only previously running clients. Verify real consumer subscriptions and lag. Retain backups through acceptance.

~~~powershell
Invoke-CheckedDocker compose run --rm --no-deps kafka-init
Invoke-CheckedDocker compose start @apps
~~~

## Rollback

Keep clients stopped. If all original containers still exist and none has been replaced, restore the original Compose file and environment first, then run docker start worksphere-kafka-1 worksphere-kafka-2 worksphere-kafka-3. Check quorum, the before snapshot and Test-KafkaProbe before restarting clients. Their original writable layers are intact. Leave any partial destination copies alone.

After replacement, reverting the patch alone points at empty writable layers. Preserve the failed volumes and diagnostic logs. If any business writes resumed, do not restore a stale snapshot. Reconcile those writes and offsets first. Otherwise, with explicit recovery approval, restore all three cold archives into **new** named volumes and mount them at the original path using an override. Keep the same project, network, node IDs, image and verified cluster ID. No formatting or deletion is required.

~~~powershell
Invoke-CheckedDocker compose stop -t 180 @brokers
$tag = [guid]::NewGuid().ToString('N')
$override = @('services:')
$definitions = @('volumes:')
foreach ($i in 1..3) {
  $v = "worksphere-rollback-$tag-$i"
  Invoke-CheckedDocker volume create $v
  # Set ownership only on this newly created empty recovery volume root.
  Invoke-CheckedDocker run --rm --network none --user 0:0 --entrypoint /bin/chown --mount "type=volume,source=$v,target=/var/lib/kafka/data" $image 1000:1000 /var/lib/kafka/data
  Invoke-CheckedDocker run --rm --network none --entrypoint /bin/sh --mount "type=volume,source=$v,target=/var/lib/kafka/data" $image -c 'test -w /var/lib/kafka/data'
  Restore-KafkaArchive $i $v
  $override += @("  kafka-${i}:", "    environment:", "      CLUSTER_ID: $cluster", "    volumes:", "      - ${v}:/tmp/kafka-logs")
  $definitions += @("  ${v}:", '    external: true')
}
($override + $definitions) | Set-Content "$backup/rollback.yml" -Encoding ascii
$recovery = @('compose','--project-directory',$PWD.Path,'-p','saasplatform','-f',"$backup/original.yml",'-f',"$backup/rollback.yml")
Invoke-CheckedDocker @recovery config --quiet
Invoke-CheckedDocker @recovery up -d --no-deps --pull never --force-recreate --wait --wait-timeout 240 @brokers
Get-KafkaSnapshot restored
Test-KafkaProbe
~~~

Repeat all identity, offset and ISR checks against before, now expecting /tmp/kafka-logs backed by the recovery volumes. Keep using the recovery Compose arguments for every subsequent command until the approved configuration is reconciled. Do not bring up an unqualified second stack.

## Auto-creation

The root kafka-init job explicitly creates both source topics and both DLQs. All three producers disable auto-creation. Notification's KafkaJS consumer factory inherits true. After verifying there are no external clients needing implicit topics, set allowAutoTopicCreation to false in that factory and KAFKA_AUTO_CREATE_TOPICS_ENABLE to "false" on all brokers as a separate rollout. Validate missing-topic failure in an isolated cluster, check subscriptions to both existing topics, and confirm no unintended topics appear. Keep the obsolete Kafka retry consumer disabled. Storage migration does not require a change to these flags.
