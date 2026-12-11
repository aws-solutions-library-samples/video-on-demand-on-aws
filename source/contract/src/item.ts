/*********************************************************************************************************************
 *  Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.                                           *
 *                                                                                                                    *
 *  Licensed under the Apache License, Version 2.0 (the "License"). You may not use this file except in compliance    *
 *  with the License. A copy of the License is located at                                                             *
 *                                                                                                                    *
 *      http://www.apache.org/licenses/LICENSE-2.0                                                                    *
 *                                                                                                                    *
 *  or in the 'license' file accompanying this file. This file is distributed on an 'AS IS' BASIS, WITHOUT WARRANTIES *
 *  OR CONDITIONS OF ANY KIND, express or implied. See the License for the specific language governing permissions    *
 *  and limitations under the License.                                                                                *
 *********************************************************************************************************************/

/**
 * The DynamoDB job-table item contract every workflow (level 1 transcode and the level 2 Orchestrator +
 * stages) writes, so assets made at one level show up unchanged at another (Operator CMS, smoke test,
 * GSI `srcBucket-startTime-index`). The table key is `guid`.
 */

/** Attributes written by every workflow on a successful run. */
export const ITEM_ATTRIBUTES = [
  'guid',
  'srcBucket',
  'srcVideo',
  'startTime',
  'workflowName',
  'workflowStatus',
  'probe',
  'srcHeight',
  'tier',
  'encodeJobId',
  'hlsUrl',
  'dashUrl',
  'hlsManifest',
  'dashManifest',
  'endTime',
] as const;

/** The job table's list GSI (newest first per source bucket); the Operator CMS lists assets with it. */
export const ITEM_LIST_INDEX = 'srcBucket-startTime-index';
