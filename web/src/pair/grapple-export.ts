import type { GrappleOffset } from '../render/character-engine';

export type PairNames = {
  holderAnim: string;  // AnimationSet / .x name of the holder's clip
  heldAnim: string;
  holderNode: string;  // AnimNode m_Name
  heldNode: string;
  grappleType: string; // sharedGrappleType the script begins the grapple with
  label: string;
  looped: boolean;
};

const num = (v: number) => {
  const s = (Math.round(v * 1000) / 1000).toFixed(3).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
};

export function defaultPairNames(base: string): PairNames {
  const id = base.replace(/[^A-Za-z0-9]/g, '') || 'Pair';
  return {
    holderAnim: `Bob_${id}`,
    heldAnim: `Bob_${id}_Held`,
    holderNode: `plz${id}`,
    heldNode: `plz${id}Held`,
    grappleType: `PLZ${id}`,
    label: base.trim() || id,
    looped: false,
  };
}

export function offsetsRecord(n: PairNames, g: GrappleOffset): string {
  return [
    '    {',
    `        node = "${n.holderNode}",`,
    `        label = "${n.label.replace(/"/g, '\\"')}",`,
    `        forward = ${num(g.forward)},`,
    `        side = ${num(g.side)},`,
    `        yaw = ${num(g.yaw)},`,
    '        phase = 0,',
    '        behaviour = "Grappled",',
    '    },',
  ].join('\n');
}

export function holderNodeXml(n: PairNames, g: GrappleOffset): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<animNode>
	<m_Name>${n.holderNode}</m_Name>
	<m_AnimName>${n.holderAnim}</m_AnimName>
	<m_Looped>${n.looped}</m_Looped>
	<m_Priority>8</m_Priority>
	<m_BlendTime>0.20</m_BlendTime>
	<m_SpeedScale>1.00</m_SpeedScale>
	<m_maxTorsoTwist>0.00</m_maxTorsoTwist>
	<m_SyncTrackingEnabled>false</m_SyncTrackingEnabled>
	<m_MatchingGrappledAnimNode>${n.heldNode}</m_MatchingGrappledAnimNode>
	<m_GrapplerOffsetBehaviour>Grappled</m_GrapplerOffsetBehaviour>
	<m_GrappleOffsetForward>${num(g.forward)}</m_GrappleOffsetForward>
	<m_GrappleOffsetYaw>${num(g.yaw)}</m_GrappleOffsetYaw>
	<m_Conditions x_name="bIsGrappling">
		<m_Name>bIsGrappling</m_Name>
		<m_Type>BOOL</m_Type>
		<m_Value>true</m_Value>
	</m_Conditions>
	<m_Conditions x_name="sharedGrappleType">
		<m_Name>sharedGrappleType</m_Name>
		<m_Type>STRING</m_Type>
		<m_Value>${n.grappleType}</m_Value>
	</m_Conditions>
${n.looped ? '' : `	<m_Events x_name="GrapplerLetGo">
		<m_EventName>GrapplerLetGo</m_EventName>
		<m_Time>End</m_Time>
		<m_ParameterValue>released</m_ParameterValue>
	</m_Events>
`}</animNode>
`;
}

export function heldNodeXml(n: PairNames): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<animNode>
	<m_Name>${n.heldNode}</m_Name>
	<m_AnimName>${n.heldAnim}</m_AnimName>
	<m_Looped>${n.looped}</m_Looped>
	<m_Priority>8</m_Priority>
	<m_BlendTime>0.20</m_BlendTime>
	<m_SpeedScale>1.00</m_SpeedScale>
	<m_SyncTrackingEnabled>false</m_SyncTrackingEnabled>
	<m_Conditions x_name="bBeingGrappled">
		<m_Name>bBeingGrappled</m_Name>
		<m_Type>BOOL</m_Type>
		<m_Value>true</m_Value>
	</m_Conditions>
	<m_Conditions x_name="sharedGrappleAnimNode">
		<m_Name>sharedGrappleAnimNode</m_Name>
		<m_Type>STRING</m_Type>
		<m_Value>$this</m_Value>
	</m_Conditions>
</animNode>
`;
}
