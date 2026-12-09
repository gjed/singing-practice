# The one table of the API: what each user syncs, their public name, and the gallery. The key layout and the access
# patterns are in api/src/table.ts:
#
#   the user's partition   USER#<sub>   META, PROFILE, ITEM#<kind>#<id>,  everything a user owns, one consistent query
#                                        REPORT#<entry id>, DELETED
#   by-cursor (local)      pk + cursor                                    GET /items: a user's changes since a cursor
#   a gallery entry        GAL#<id>     ENTRY                             GET /gallery/{id}: read one by id
#   gallery (global)       listPK + listSK                                GET /gallery: newest first, visible entries only
#   owner (global)         ownerSub + publishedAt                         GET /gallery/mine and delete-my-data
#
# gallery is sparse: an entry is in it only while it is visible, so a hidden entry is never listed by construction.
# by-cursor is sparse too: only synced items have a cursor. It holds only the keys (the cursor, and the table's), and a
# query for whole items has DynamoDB fetch each from the table, so an item's value is stored once.
#
# Cost: PROVISIONED, inside the DynamoDB free tier, which is 25 read and 25 write capacity units for the whole account
# (every table and index in it) and 25 GB of storage, with no end date. Beyond it a unit costs money every hour (about
# 13 USD a month for 25 write units), and the 5 USD budget would be gone: a table that goes over the allowance is a bug,
# and api.tftest.hcl asserts the total. On-demand would bill each request and has no free allowance for it. The local
# index has no capacity of its own: it spends the table's.
#
# Provisioned capacity is also the ceiling of what an anonymous reader can make the table do: a flood of gallery reads that
# the API's throttle lets through uses up the gallery index's units, DynamoDB answers "throughput exceeded", and the API
# answers 503 with Retry-After. It costs nothing more.
#
# The split below favours the table: the sync of a signed-in user (consistent reads of the change feed, one transaction
# a write) is nearly all of the traffic. The gallery index serves the public list, which is read heavy; the owner index
# serves the owner's list and delete-my-data, and both indexes are written only when an entry is published, renamed,
# reported (its count of reports is on the entry) or hidden. Each index write costs as much as the entry (up to 16 KiB of
# text), and idle units bank for 5 minutes. The report route is one of the heavy ones, 1 a second, for that reason.
#
# Moderation needs nothing more of the table. A report is a row in the reporter's own partition (REPORT#<entry id>, so
# delete-my-data finds it with the rest). The per-account rate limits (api/src/rate.ts) are one small row each in the
# same partition (RATE#publish, RATE#report), overwritten when its window ends: no old row piles up, so those rows have no
# time to live, and there is no index to add.
#
# The one time to live is for the deleted-account marker (DELETED, written by DELETE /me): `expiresAt`, in epoch seconds, is
# on that row only. DynamoDB removes an expired row at no write cost, usually within hours and sometimes a day or two after,
# so the API compares the expiry itself and treats the row as a marker only until then. Nothing else has `expiresAt`.
locals {
  dynamodb_capacity = {
    table   = { read = 13, write = 17 }
    gallery = { read = 8, write = 4 }
    owner   = { read = 4, write = 4 }
  }
}

resource "aws_dynamodb_table" "main" {
  name         = "singing-practice"
  billing_mode = "PROVISIONED"
  tags         = local.tags_storage

  read_capacity  = local.dynamodb_capacity.table.read
  write_capacity = local.dynamodb_capacity.table.write

  hash_key  = "pk"
  range_key = "sk"

  # The table is the only server copy of what users sync. A delete needs this switched off first.
  deletion_protection_enabled = true

  # Restore to any second of the last 35 days. Priced per GB of table a month (about 0.2 USD): cents for this table, and
  # worth it for the only server copy of the users' data.
  point_in_time_recovery {
    enabled = true
  }

  # Expires the deleted-account marker (api/src/account.ts). An attribute that is not a key is not declared here.
  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }

  attribute {
    name = "pk"
    type = "S"
  }

  attribute {
    name = "sk"
    type = "S"
  }

  attribute {
    name = "cursor"
    type = "N"
  }

  attribute {
    name = "listPK"
    type = "S"
  }

  attribute {
    name = "listSK"
    type = "S"
  }

  attribute {
    name = "ownerSub"
    type = "S"
  }

  attribute {
    name = "publishedAt"
    type = "S"
  }

  # A local index can only be made with the table.
  local_secondary_index {
    name            = "by-cursor"
    range_key       = "cursor"
    projection_type = "KEYS_ONLY"
  }

  global_secondary_index {
    name            = "gallery"
    projection_type = "ALL"
    read_capacity   = local.dynamodb_capacity.gallery.read
    write_capacity  = local.dynamodb_capacity.gallery.write

    key_schema {
      attribute_name = "listPK"
      key_type       = "HASH"
    }

    key_schema {
      attribute_name = "listSK"
      key_type       = "RANGE"
    }
  }

  global_secondary_index {
    name            = "owner"
    projection_type = "ALL"
    read_capacity   = local.dynamodb_capacity.owner.read
    write_capacity  = local.dynamodb_capacity.owner.write

    key_schema {
      attribute_name = "ownerSub"
      key_type       = "HASH"
    }

    key_schema {
      attribute_name = "publishedAt"
      key_type       = "RANGE"
    }
  }
}
