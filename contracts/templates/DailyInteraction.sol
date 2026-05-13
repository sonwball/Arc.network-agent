// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Minimal template for independent daily Arc Testnet activity.
/// @dev Do not hardcode wallet addresses in public source. Pass user-specific values at deployment time.
contract DailyInteraction {
    address public immutable owner;
    uint256 public immutable createdAt;
    uint256 public pingCount;

    event Ping(address indexed caller, uint256 indexed sequence, bytes32 noteHash);
    event NativeReceived(address indexed from, uint256 amount, bytes32 noteHash);

    error NotOwner();

    constructor() {
        owner = msg.sender;
        createdAt = block.timestamp;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    function ping(bytes32 noteHash) external onlyOwner returns (uint256 sequence) {
        sequence = ++pingCount;
        emit Ping(msg.sender, sequence, noteHash);
    }

    function receiveNative(bytes32 noteHash) external payable {
        emit NativeReceived(msg.sender, msg.value, noteHash);
    }
}
