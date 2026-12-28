// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ISelfAgentRegistry} from "../../src/ISelfAgentRegistry.sol";

/// @dev A settable stand-in for the Self Agent ID registry. Each field is set per agent.
contract MockRegistry is ISelfAgentRegistry {
    struct Agent {
        bool verified;
        bool fresh;
        uint256 expiresAt;
        uint256 nullifier;
        address provider;
    }

    address public override selfProofProvider;
    mapping(bytes32 => uint256) public ids;
    mapping(uint256 => Agent) public agents;

    constructor(address selfProvider_) {
        selfProofProvider = selfProvider_;
    }

    function setAgent(address agent, uint256 id, Agent calldata a) external {
        ids[bytes32(uint256(uint160(agent)))] = id;
        agents[id] = a;
    }

    function setFresh(uint256 id, bool fresh) external {
        agents[id].fresh = fresh;
    }

    function setSelfProvider(address p) external {
        selfProofProvider = p;
    }

    function getAgentId(bytes32 key) external view returns (uint256) {
        return ids[key];
    }

    function isVerifiedAgent(bytes32 key) external view returns (bool) {
        return agents[ids[key]].verified;
    }

    function hasHumanProof(uint256 id) external view returns (bool) {
        return agents[id].verified;
    }

    function isProofFresh(uint256 id) external view returns (bool) {
        return agents[id].fresh;
    }

    function proofExpiresAt(uint256 id) external view returns (uint256) {
        return agents[id].expiresAt;
    }

    function getHumanNullifier(uint256 id) external view returns (uint256) {
        return agents[id].nullifier;
    }

    function getProofProvider(uint256 id) external view returns (address) {
        return agents[id].provider;
    }

    function sameHuman(uint256 a, uint256 b) external view returns (bool) {
        return agents[a].nullifier != 0 && agents[a].nullifier == agents[b].nullifier;
    }
}
